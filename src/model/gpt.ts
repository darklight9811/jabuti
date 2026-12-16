import { add, embedding, gelu, layerNorm, matmul, reshape, scale, softmax, tensor, Tensor, transpose, rng, randn } from "../tensor/index.ts";

export interface GPTConfig { vocab: number; ctx: number; dim: number; heads: number; layers: number }
export interface Param { name: string; t: Tensor }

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

  constructor(public cfg: GPTConfig, seed = 1) {
    const { vocab, ctx, dim, heads, layers } = cfg, hs = dim / heads, r = rng(seed);
    if (dim % heads) throw new Error("dim must be divisible by heads");
    const make = (name: string, shape: number[], std: number, fill?: number) => {
      const n = shape.reduce((a, b) => a * b, 1);
      const t = tensor(fill === undefined ? Array.from({ length: n }, () => randn(r) * std) : new Array(n).fill(fill), shape, true);
      this.p.set(name, t);
      this.params.push({ name, t });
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
  }

  private w = (n: string) => this.p.get(n)!;

  /** ids: B*T tokens row-major -> logits [B*T, vocab]. Output head is tied to wte. */
  forward(ids: Int32Array, B: number, T: number): Tensor {
    const { ctx, dim, heads, layers } = this.cfg, hs = dim / heads, w = this.w;
    if (T > ctx) throw new Error(`T=${T} > ctx=${ctx}`);
    const pos = new Int32Array(B * T).map((_, i) => i % T);
    let x = add(embedding(w("wte"), ids), embedding(w("wpe"), pos));
    for (let l = 0; l < layers; l++) {
      const h = layerNorm(x, w(`${l}.ln1.g`), w(`${l}.ln1.b`));
      let att: Tensor | null = null;
      for (let i = 0; i < heads; i++) {
        const q = reshape(add(matmul(h, w(`${l}.${i}.q`)), w(`${l}.${i}.qb`)), [B, T, hs]);
        const k = reshape(add(matmul(h, w(`${l}.${i}.k`)), w(`${l}.${i}.kb`)), [B, T, hs]);
        const v = reshape(add(matmul(h, w(`${l}.${i}.v`)), w(`${l}.${i}.vb`)), [B, T, hs]);
        const a = matmul(softmax(add(scale(matmul(q, transpose(k)), 1 / Math.sqrt(hs)), causal(T))), v);
        const o = matmul(reshape(a, [B * T, hs]), w(`${l}.${i}.o`));
        att = att ? add(att, o) : o;
      }
      x = add(x, add(att!, w(`${l}.bo`)));
      const h2 = layerNorm(x, w(`${l}.ln2.g`), w(`${l}.ln2.b`));
      x = add(x, add(matmul(gelu(add(matmul(h2, w(`${l}.w1`)), w(`${l}.b1`))), w(`${l}.w2`)), w(`${l}.b2`)));
    }
    return matmul(layerNorm(x, w("lnf.g"), w("lnf.b")), transpose(w("wte")));
  }
}
