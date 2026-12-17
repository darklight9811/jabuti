import { add, checkpoint, embedding, gelu, layerNorm, matmul, reshape, scale, softmax, tensor, Tensor, transpose, rng, randn } from "../../tensor/index.ts";

export type LoraTarget = "q" | "k" | "v" | "o" | "w1" | "w2";
/** Low-rank adapters on the chosen matrices: y = xW + (x A B) * alpha/rank. The base is frozen; only A and B train. */
export interface LoraConfig { rank: number; alpha: number; targets: LoraTarget[] }
export interface GPTConfig { vocab: number; ctx: number; dim: number; heads: number; layers: number; lora?: LoraConfig; /** recompute each block in backward instead of storing its activations (less memory, ~1/3 more compute) */ checkpoint?: boolean }
export interface Param { name: string; t: Tensor; adapter?: boolean }

const maskCache = new Map<number, Tensor>();
const causal = (T: number) => {
  let m = maskCache.get(T);
  if (!m) {
    const d = new Float32Array(T * T);
    for (let i = 0; i < T; i++) for (let j = i + 1; j < T; j++) d[i * T + j] = -1e9;
    maskCache.set(T, (m = tensor(d, [T, T])));
  }
  return m;
};

/** GPT-style decoder. Heads are separate weight matrices (no permute op needed): outputs are summed, which equals concat + Wo. */
export class GPT {
  params: Param[] = [];
  private p = new Map<string, Tensor>();

  /** `init: false` skips the random draw (zeros instead) for callers that overwrite every weight straight away: loading a checkpoint, importing GPT-2. */
  constructor(public cfg: GPTConfig, seed = 1, init = true) {
    const { vocab, ctx, dim, heads, layers } = cfg, hs = dim / heads, r = rng(seed);
    if (dim % heads) throw new Error("dim must be divisible by heads");
    const make = (name: string, shape: number[], std: number, fill?: number, adapter = false) => {
      const n = shape.reduce((a, b) => a * b, 1);
      const d = new Float32Array(n);
      if (fill !== undefined) d.fill(fill); else if (init) for (let i = 0; i < n; i++) d[i] = randn(r) * std;
      const t = new Tensor(d, shape, true);
      this.p.set(name, t);
      this.params.push({ name, t, adapter });
    };
    make("wte", [vocab, dim], 0.02);
    make("wpe", [ctx, dim], 0.02);
    const proj = 0.02 / Math.sqrt(2 * layers);
    for (let l = 0; l < layers; l++) {
      make(`${l}.ln1.g`, [dim], 0, 1); make(`${l}.ln1.b`, [dim], 0, 0);
      for (let h = 0; h < heads; h++) {
        make(`${l}.${h}.q`, [dim, hs], 0.02); make(`${l}.${h}.k`, [dim, hs], 0.02);
        make(`${l}.${h}.v`, [dim, hs], 0.02); make(`${l}.${h}.o`, [hs, dim], proj);
        for (const b of ["qb", "kb", "vb"]) make(`${l}.${h}.${b}`, [hs], 0, 0); // zero-init; GPT-2 checkpoints carry them
      }
      make(`${l}.bo`, [dim], 0, 0);
      make(`${l}.ln2.g`, [dim], 0, 1); make(`${l}.ln2.b`, [dim], 0, 0);
      make(`${l}.w1`, [dim, 4 * dim], 0.02); make(`${l}.b1`, [4 * dim], 0, 0);
      make(`${l}.w2`, [4 * dim, dim], proj); make(`${l}.b2`, [dim], 0, 0);
    }
    make("lnf.g", [dim], 0, 1); make("lnf.b", [dim], 0, 0);

    if (cfg.lora) { // adapters are appended after all base params, so base order never changes
      const { rank, targets } = cfg.lora, base = [...this.params];
      for (const { name, t } of base) {
        if (!targets.includes(name.split(".").at(-1) as LoraTarget) || t.shape.length !== 2) continue;
        make(`${name}.A`, [t.shape[0]!, rank], 1 / Math.sqrt(t.shape[0]!), undefined, true);
        make(`${name}.B`, [rank, t.shape[1]!], 0, 0, true);
      }
      for (const { t } of base) t.requiresGrad = false;
    }
  }

  /** Parameters that receive gradients (everything, or only the adapters under LoRA). */
  get trainable() { return this.params.filter((p) => p.t.requiresGrad); }

  private w = (n: string) => this.p.get(n)!;

  /** x·W, plus the low-rank path when `name` has an adapter. */
  private lin = (x: Tensor, name: string) => {
    const y = matmul(x, this.w(name)), a = this.p.get(`${name}.A`);
    return a ? add(y, scale(matmul(matmul(x, a), this.w(`${name}.B`)), this.cfg.lora!.alpha / this.cfg.lora!.rank)) : y;
  };

  /** ids: B*T tokens row-major -> logits [B*T, vocab]. Output head is tied to wte. */
  forward(ids: Int32Array, B: number, T: number): Tensor {
    const { ctx, dim, heads, layers } = this.cfg, hs = dim / heads, w = this.w, lin = this.lin;
    if (T > ctx) throw new Error(`T=${T} > ctx=${ctx}`);
    const pos = new Int32Array(B * T).map((_, i) => i % T);
    let x = add(embedding(w("wte"), ids), embedding(w("wpe"), pos));
    const block = (l: number, x: Tensor) => {
      const h = layerNorm(x, w(`${l}.ln1.g`), w(`${l}.ln1.b`));
      let att: Tensor | null = null;
      for (let i = 0; i < heads; i++) {
        const q = reshape(add(lin(h, `${l}.${i}.q`), w(`${l}.${i}.qb`)), [B, T, hs]);
        const k = reshape(add(lin(h, `${l}.${i}.k`), w(`${l}.${i}.kb`)), [B, T, hs]);
        const v = reshape(add(lin(h, `${l}.${i}.v`), w(`${l}.${i}.vb`)), [B, T, hs]);
        const a = matmul(softmax(add(scale(matmul(q, transpose(k)), 1 / Math.sqrt(hs)), causal(T))), v);
        const o = lin(reshape(a, [B * T, hs]), `${l}.${i}.o`);
        att = att ? add(att, o) : o;
      }
      x = add(x, add(att!, w(`${l}.bo`)));
      const h2 = layerNorm(x, w(`${l}.ln2.g`), w(`${l}.ln2.b`));
      return add(x, add(lin(gelu(add(lin(h2, `${l}.w1`), w(`${l}.b1`))), `${l}.w2`), w(`${l}.b2`)));
    };
    for (let l = 0; l < layers; l++) x = this.cfg.checkpoint ? checkpoint((xi) => block(l, xi), x) : block(l, x);
    return matmul(layerNorm(x, w("lnf.g"), w("lnf.b")), transpose(w("wte")));
  }
}
