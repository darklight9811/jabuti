import { dlopen } from "bun:ffi";
import { libBuilt, libPath } from "../../native/lib.ts";
import type { Backend, Kernels } from "../domain/backend.ts";

/**
 * The Rust kernels in `native/` (threaded, AVX2+FMA matmul and the tensor ops with their backward passes), loaded through `bun:ffi`. Build them with `bun run build:native`.
 * `JABUTI_NATIVE` points at another copy of the library; `JABUTI_THREADS` sets the size of its thread pool (default: every logical core).
 */
/** The Rust side trusts the sizes it is given and writes through raw pointers: a shape bug in TypeScript must stop here, not corrupt memory. */
const fits = (what: string, a: Float32Array, n: number) => {
  if (a.length < n) throw new Error(`native ${what}: buffer holds ${a.length} floats, the shape needs ${n}`);
};

const sym = {
  jb_matmul_batch: { args: ["ptr", "ptr", "ptr", "u32", "u32", "u32", "u32", "u32", "u32", "u32", "u32", "u32", "u32"], returns: "void" },
  jb_matmul: { args: ["ptr", "ptr", "ptr", "u32", "u32", "u32", "u32", "u32", "u32"], returns: "void" },
  jb_add: { args: ["ptr", "ptr", "ptr", "u32", "u32"], returns: "void" },
  jb_mul: { args: ["ptr", "ptr", "ptr", "u32", "u32"], returns: "void" },
  jb_scale: { args: ["ptr", "ptr", "f32", "u32"], returns: "void" },
  jb_axpy: { args: ["ptr", "ptr", "f32", "u32"], returns: "void" },
  jb_addmod: { args: ["ptr", "ptr", "u32", "u32"], returns: "void" },
  jb_mulga: { args: ["ptr", "ptr", "ptr", "u32", "u32"], returns: "void" },
  jb_mulgb: { args: ["ptr", "ptr", "ptr", "u32", "u32"], returns: "void" },
  jb_sum: { args: ["ptr", "u32"], returns: "f32" },
  jb_transpose: { args: ["ptr", "ptr", "u32", "u32", "u32", "u32"], returns: "void" },
  jb_attn: { args: ["ptr", "ptr", "ptr", "ptr", "ptr", "u32", "u32", "u32", "f32"], returns: "void" },
  jb_attn_back: { args: ["ptr", "ptr", "ptr", "ptr", "ptr", "ptr", "ptr", "ptr", "ptr", "u32", "u32", "u32", "f32"], returns: "void" },
  jb_softmax: { args: ["ptr", "ptr", "u32", "u32"], returns: "void" },
  jb_softmax_back: { args: ["ptr", "ptr", "ptr", "u32", "u32"], returns: "void" },
  jb_gelu: { args: ["ptr", "ptr", "u32"], returns: "void" },
  jb_gelu_back: { args: ["ptr", "ptr", "ptr", "u32"], returns: "void" },
  jb_layernorm: { args: ["ptr", "ptr", "ptr", "ptr", "ptr", "ptr", "u32", "u32", "f32"], returns: "void" },
  jb_layernorm_back_x: { args: ["ptr", "ptr", "ptr", "ptr", "ptr", "u32", "u32"], returns: "void" },
  jb_layernorm_back_p: { args: ["ptr", "ptr", "ptr", "ptr", "u32", "u32"], returns: "void" },
  jb_embedding: { args: ["ptr", "ptr", "ptr", "u32", "u32"], returns: "void" },
  jb_embedding_back: { args: ["ptr", "ptr", "ptr", "u32", "u32"], returns: "void" },
  jb_xent: { args: ["ptr", "ptr", "ptr", "u32", "u32"], returns: "f32" },
  jb_xent_back: { args: ["ptr", "ptr", "ptr", "f32", "u32", "u32"], returns: "void" },
  jb_topk_gate: { args: ["ptr", "ptr", "ptr", "u32", "u32", "u32"], returns: "void" },
  jb_topk_gate_back: { args: ["ptr", "ptr", "ptr", "ptr", "u32", "u32", "u32"], returns: "void" },
  jb_gather: { args: ["ptr", "ptr", "ptr", "u32", "u32"], returns: "void" },
  jb_scatter_add: { args: ["ptr", "ptr", "ptr", "u32", "u32"], returns: "void" },
  jb_combine: { args: ["ptr", "ptr", "ptr", "ptr", "u32", "u32"], returns: "void" },
  jb_combine_back: { args: ["ptr", "ptr", "ptr", "ptr", "ptr", "ptr", "u32", "u32"], returns: "void" },
  jb_fp8_fq: { args: ["ptr", "ptr", "u32", "u32", "u32", "u32", "u32"], returns: "void" },
  jb_logp: { args: ["ptr", "ptr", "ptr", "ptr", "u32", "u32"], returns: "void" },
  jb_xent_back_w: { args: ["ptr", "ptr", "ptr", "ptr", "u32", "u32"], returns: "void" },
  jb_adamw: { args: ["ptr", "ptr", "ptr", "ptr", "u32", "f32", "f32", "f32", "f32", "f32", "f32", "f32", "f32"], returns: "void" },
} as const;

const load = () => dlopen(libPath(), sym).symbols;

/** Is the library built (and loadable)? */
export const nativeAvailable = () => {
  try {
    return libBuilt() && !!load();
  } catch {
    return false;
  }
};

export const native = (): Backend => {
  const s = load();
  const kernels: Kernels = {
    matmulBatch: (o, a, b, M, K, N, ta, tb, acc, batch, sa, sb, so) => (
      fits("matmul", o, (batch - 1) * so + M * N),
      fits("matmul a", a, (batch - 1) * sa + M * K),
      fits("matmul b", b, (batch - 1) * sb + K * N),
      s.jb_matmul_batch(o, a, b, M, K, N, +ta, +tb, +acc, batch, sa, sb, so)
    ),
    add: (o, a, b) => s.jb_add(o, a, b, o.length, b.length),
    mul: (o, a, b) => s.jb_mul(o, a, b, o.length, b.length),
    scale: (o, a, k) => s.jb_scale(o, a, k, o.length),
    axpy: (y, x, k) => s.jb_axpy(y, x, k, y.length),
    addmod: (y, x) => s.jb_addmod(y, x, x.length, y.length),
    mulga: (y, g, b) => s.jb_mulga(y, g, b, y.length, b.length),
    mulgb: (y, g, a) => s.jb_mulgb(y, g, a, g.length, y.length),
    sum: (a) => s.jb_sum(a, a.length),
    transpose: (o, a, batch, R, C, acc) => s.jb_transpose(o, a, batch, R, C, +acc),
    attention: (o, lse, q, k, v, B, T, hs, sc) => (
      fits("attention", q, B * T * hs),
      fits("attention k", k, B * T * hs),
      fits("attention v", v, B * T * hs),
      fits("attention out", o, B * T * hs),
      fits("attention lse", lse, B * T),
      s.jb_attn(o, lse, q, k, v, B, T, hs, sc)
    ),
    attentionBack: (dq, dk, dv, g, o, lse, q, k, v, B, T, hs, sc) => s.jb_attn_back(dq, dk, dv, g, o, lse, q, k, v, B, T, hs, sc),
    softmax: (o, a, D) => s.jb_softmax(o, a, a.length / D, D),
    softmaxBack: (y, g, o, D) => s.jb_softmax_back(y, g, o, y.length / D, D),
    gelu: (o, a) => s.jb_gelu(o, a, o.length),
    geluBack: (y, g, a) => s.jb_gelu_back(y, g, a, y.length),
    layerNorm: (o, xh, inv, x, gam, be, D, eps) => s.jb_layernorm(o, xh, inv, x, gam, be, x.length / D, D, eps),
    layerNormBackX: (y, xh, inv, g, gam, D) => s.jb_layernorm_back_x(y, xh, inv, g, gam, y.length / D, D),
    layerNormBackP: (gg, gb, xh, g, D) => s.jb_layernorm_back_p(gg ?? null, gb ?? null, xh, g, g.length / D, D),
    embedding: (o, t, ids, D) => s.jb_embedding(o, t, ids, ids.length, D),
    embeddingBack: (y, ids, g, D) => s.jb_embedding_back(y, ids, g, ids.length, D),
    xent: (p, lg, tg, V) => s.jb_xent(p, lg, tg, tg.length, V),
    xentBack: (y, p, tg, k, V) => s.jb_xent_back(y, p, tg, k, tg.length, V),
    topkGate: (l, idx, g, N, E, k) => s.jb_topk_gate(l, idx, g, N, E, k),
    topkGateBack: (gl, g, gates, idx, N, E, k) => s.jb_topk_gate_back(gl, g, gates, idx, N, E, k),
    gather: (o, src, rows, D) => s.jb_gather(o, src, rows, rows.length, D),
    scatterAdd: (y, g, rows, D) => s.jb_scatter_add(y, g, rows, rows.length, D),
    combine: (o, y, rows, w, D) => s.jb_combine(o, y, rows, w, rows.length, D),
    combineBack: (gy, gw, g, y, rows, w, D) => s.jb_combine_back(gy, gw, g, y, rows, w, rows.length, D),
    fq: (o, src, rows, cols, tr, tc, fmt) => s.jb_fp8_fq(o, src, rows, cols, tr, tc, fmt),
    logp: (p, lp, lg, tg, V) => s.jb_logp(p, lp, lg, tg, tg.length, V),
    xentBackW: (y, p, tg, w, V) => s.jb_xent_back_w(y, p, tg, w, tg.length, V),
    adamw: (w, g, m, v, o) => s.jb_adamw(w, g, m, v, w.length, o.lr, o.b1, o.b2, o.eps, o.wd, o.k, o.c1, o.c2),
  };
  return {
    id: "native",
    kernels,
    matmul: (o, a, b, M, K, N, ta, tb, acc) => (fits("matmul", o, M * N), fits("matmul a", a, M * K), fits("matmul b", b, K * N), s.jb_matmul(o, a, b, M, K, N, +ta, +tb, +acc)),
  };
};
