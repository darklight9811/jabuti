import { GPT, type GPTConfig } from "../domain/gpt.ts";
import { readSafetensors, type RawTensor } from "./safetensors.ts";

type Tensors = Map<string, RawTensor>;
const cols = (W: Float32Array, rows: number, stride: number, c0: number, width: number) => {
  const o = new Float32Array(rows * width);
  for (let r = 0; r < rows; r++) for (let j = 0; j < width; j++) o[r * width + j] = W[r * stride + c0 + j]!;
  return o;
};

/** HF GPT-2 layout -> our per-head layout. GPT-2 Conv1D weights are already [in, out]. */
export const fromGPT2 = (t: Tensors, cfg: GPTConfig) => {
  const get = (n: string) =>
    (
      t.get(n) ??
      t.get(`transformer.${n}`) ??
      (() => {
        throw new Error(`missing tensor ${n}`);
      })()
    ).data;
  const m = new GPT(cfg, 1, false),
    set = (n: string, d: Float32Array) => {
      const p = m.params.find((x) => x.name === n)!.t;
      if (p.size !== d.length) throw new Error(`${n}: size ${d.length} != ${p.size}`);
      p.data.set(d);
    };
  const { dim: D, heads: H, layers: L } = cfg,
    hs = D / H;
  set("wte", get("wte.weight"));
  set("wpe", get("wpe.weight").subarray(0, cfg.ctx * D));
  for (let l = 0; l < L; l++) {
    const p = `h.${l}.`,
      W = get(p + "attn.c_attn.weight"),
      b = get(p + "attn.c_attn.bias"),
      O = get(p + "attn.c_proj.weight");
    set(`${l}.ln1.g`, get(p + "ln_1.weight"));
    set(`${l}.ln1.b`, get(p + "ln_1.bias"));
    for (let h = 0; h < H; h++) {
      (["q", "k", "v"] as const).forEach((s, i) => {
        set(`${l}.${h}.${s}`, cols(W, D, 3 * D, i * D + h * hs, hs));
        set(`${l}.${h}.${s}b`, b.slice(i * D + h * hs, i * D + (h + 1) * hs));
      });
      set(`${l}.${h}.o`, O.slice(h * hs * D, (h + 1) * hs * D));
    }
    set(`${l}.bo`, get(p + "attn.c_proj.bias"));
    set(`${l}.ln2.g`, get(p + "ln_2.weight"));
    set(`${l}.ln2.b`, get(p + "ln_2.bias"));
    set(`${l}.w1`, get(p + "mlp.c_fc.weight"));
    set(`${l}.b1`, get(p + "mlp.c_fc.bias"));
    set(`${l}.w2`, get(p + "mlp.c_proj.weight"));
    set(`${l}.b2`, get(p + "mlp.c_proj.bias"));
  }
  set("lnf.g", get("ln_f.weight"));
  set("lnf.b", get("ln_f.bias"));
  return m;
};

/** Inverse of fromGPT2 (lets us export, and test the mapping by round trip). */
export const toGPT2 = (m: GPT): Tensors => {
  if (m.cfg.span) throw new Error("the GPT-2 format has no local attention: this model cannot be exported in it");
  if (m.cfg.mla) throw new Error("the GPT-2 format has no latent attention: this model cannot be exported in it");
  if (m.cfg.rope) throw new Error("the GPT-2 format has no rotary positions: this model cannot be exported in it");
  const { dim: D, heads: H, layers: L, ctx } = m.cfg,
    hs = D / H,
    out: Tensors = new Map();
  const g = (n: string) => m.params.find((x) => x.name === n)!.t.data,
    put = (n: string, shape: number[], data: Float32Array) => void out.set(n, { shape, data });
  put("wte.weight", [m.cfg.vocab, D], g("wte"));
  put("wpe.weight", [ctx, D], g("wpe"));
  for (let l = 0; l < L; l++) {
    const p = `h.${l}.`,
      W = new Float32Array(D * 3 * D),
      b = new Float32Array(3 * D),
      O = new Float32Array(D * D);
    for (let h = 0; h < H; h++) {
      (["q", "k", "v"] as const).forEach((s, i) => {
        const w = g(`${l}.${h}.${s}`),
          c0 = i * D + h * hs;
        for (let r = 0; r < D; r++) for (let j = 0; j < hs; j++) W[r * 3 * D + c0 + j] = w[r * hs + j]!;
        b.set(g(`${l}.${h}.${s}b`), c0);
      });
      O.set(g(`${l}.${h}.o`), h * hs * D);
    }
    put(p + "ln_1.weight", [D], g(`${l}.ln1.g`));
    put(p + "ln_1.bias", [D], g(`${l}.ln1.b`));
    put(p + "attn.c_attn.weight", [D, 3 * D], W);
    put(p + "attn.c_attn.bias", [3 * D], b);
    put(p + "attn.c_proj.weight", [D, D], O);
    put(p + "attn.c_proj.bias", [D], g(`${l}.bo`));
    put(p + "ln_2.weight", [D], g(`${l}.ln2.g`));
    put(p + "ln_2.bias", [D], g(`${l}.ln2.b`));
    put(p + "mlp.c_fc.weight", [D, 4 * D], g(`${l}.w1`));
    put(p + "mlp.c_fc.bias", [4 * D], g(`${l}.b1`));
    put(p + "mlp.c_proj.weight", [4 * D, D], g(`${l}.w2`));
    put(p + "mlp.c_proj.bias", [D], g(`${l}.b2`));
  }
  put("ln_f.weight", [D], g("lnf.g"));
  put("ln_f.bias", [D], g("lnf.b"));
  return out;
};

/** Directory with config.json + model.safetensors (HF GPT-2 family). */
export const loadGPT2 = async (dir: string, maxCtx = 1024) => {
  const c = (await Bun.file(`${dir}/config.json`).json()) as Record<string, number>;
  const cfg: GPTConfig = { vocab: c.vocab_size!, ctx: Math.min(maxCtx, c.n_positions ?? c.n_ctx ?? 1024), dim: c.n_embd!, heads: c.n_head!, layers: c.n_layer! };
  return { model: fromGPT2(await readSafetensors(`${dir}/model.safetensors`), cfg), config: c };
};
