import type { GPT } from "../../model/index.ts";

/** An independent float64 implementation of the GPT forward pass, written straight from the maths (no shared code with src/tensor or src/model/gpt.ts). `p` maps parameter names to float64 values so tests can perturb them exactly. */
export const refParams = (m: GPT) => new Map(m.params.map(({ name, t }) => [name, Float64Array.from(t.data)]));

const mm = (a: Float64Array, b: Float64Array, M: number, K: number, N: number) => {
  const o = new Float64Array(M * N);
  for (let i = 0; i < M; i++) for (let k = 0; k < K; k++) for (let j = 0; j < N; j++) o[i * N + j]! += a[i * K + k]! * b[k * N + j]!;
  return o;
};
const ln = (x: Float64Array, g: Float64Array, b: Float64Array, R: number, D: number) => {
  const o = new Float64Array(x.length);
  for (let r = 0; r < R; r++) {
    let mu = 0,
      v = 0;
    for (let j = 0; j < D; j++) mu += x[r * D + j]!;
    mu /= D;
    for (let j = 0; j < D; j++) v += (x[r * D + j]! - mu) ** 2;
    const s = 1 / Math.sqrt(v / D + 1e-5);
    for (let j = 0; j < D; j++) o[r * D + j] = (x[r * D + j]! - mu) * s * g[j]! + b[j]!;
  }
  return o;
};
const gelu = (x: number) => 0.5 * x * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (x + 0.044715 * x ** 3)));

export const refForward = (cfg: { vocab: number; ctx: number; dim: number; heads: number; layers: number }, P: Map<string, Float64Array>, ids: Int32Array, B: number, T: number) => {
  const { vocab, dim, heads, layers } = cfg,
    hs = dim / heads,
    R = B * T,
    p = (n: string) => P.get(n)!;
  let x = new Float64Array(R * dim);
  for (let r = 0; r < R; r++) for (let j = 0; j < dim; j++) x[r * dim + j] = p("wte")[ids[r]! * dim + j]! + p("wpe")[(r % T) * dim + j]!;
  for (let l = 0; l < layers; l++) {
    const h = ln(x, p(`${l}.ln1.g`), p(`${l}.ln1.b`), R, dim),
      att = new Float64Array(R * dim);
    for (let i = 0; i < heads; i++) {
      const proj = (n: string) => {
        const y = mm(h, p(`${l}.${i}.${n}`), R, dim, hs),
          b = p(`${l}.${i}.${n}b`);
        for (let r = 0; r < R; r++) for (let j = 0; j < hs; j++) y[r * hs + j]! += b[j]!;
        return y;
      };
      const q = proj("q"),
        k = proj("k"),
        v = proj("v"),
        a = new Float64Array(R * hs);
      for (let b = 0; b < B; b++)
        for (let t = 0; t < T; t++) {
          const sc: number[] = [];
          for (let u = 0; u <= t; u++) {
            let s = 0;
            for (let j = 0; j < hs; j++) s += q[(b * T + t) * hs + j]! * k[(b * T + u) * hs + j]!;
            sc.push(s / Math.sqrt(hs));
          }
          const m = Math.max(...sc),
            e = sc.map((s) => Math.exp(s - m)),
            z = e.reduce((s, w) => s + w, 0);
          for (let u = 0; u <= t; u++) for (let j = 0; j < hs; j++) a[(b * T + t) * hs + j]! += (e[u]! / z) * v[(b * T + u) * hs + j]!;
        }
      const o = mm(a, p(`${l}.${i}.o`), R, hs, dim);
      for (let n = 0; n < att.length; n++) att[n]! += o[n]!;
    }
    for (let r = 0; r < R; r++) for (let j = 0; j < dim; j++) x[r * dim + j]! += att[r * dim + j]! + p(`${l}.bo`)[j]!;
    const h2 = ln(x, p(`${l}.ln2.g`), p(`${l}.ln2.b`), R, dim),
      f = mm(h2, p(`${l}.w1`), R, dim, 4 * dim);
    for (let r = 0; r < R; r++) for (let j = 0; j < 4 * dim; j++) f[r * 4 * dim + j] = gelu(f[r * 4 * dim + j]! + p(`${l}.b1`)[j]!);
    const g = mm(f, p(`${l}.w2`), R, 4 * dim, dim);
    for (let r = 0; r < R; r++) for (let j = 0; j < dim; j++) x[r * dim + j]! += g[r * dim + j]! + p(`${l}.b2`)[j]!;
  }
  const y = ln(x, p("lnf.g"), p("lnf.b"), R, dim),
    logits = new Float64Array(R * vocab);
  for (let r = 0; r < R; r++)
    for (let v = 0; v < vocab; v++) {
      let s = 0;
      for (let j = 0; j < dim; j++) s += y[r * dim + j]! * p("wte")[v * dim + j]!;
      logits[r * vocab + v] = s;
    }
  return logits;
};

export const refLoss = (logits: Float64Array, targets: Int32Array, vocab: number) => {
  let loss = 0;
  for (let r = 0; r < targets.length; r++) {
    let m = -Infinity;
    for (let v = 0; v < vocab; v++) m = Math.max(m, logits[r * vocab + v]!);
    let z = 0;
    for (let v = 0; v < vocab; v++) z += Math.exp(logits[r * vocab + v]! - m);
    loss -= logits[r * vocab + targets[r]!]! - m - Math.log(z);
  }
  return loss / targets.length;
};
