import { backend } from "../domain/backend.ts";
import { op, type Tensor } from "../domain/tensor.ts";

/** Mixture-of-experts routing ops. Each has a Rust kernel (native backend) and a plain loop that is the reference. */

/** Top-`k` experts per row of `logits` [N, E] and softmax gates over just those `k`: returns gates [N, k] (differentiable) and the chosen expert ids [N * k]. */
export const topkGate = (logits: Tensor, k: number) => {
  const [N, E] = logits.shape as [number, number];
  if (k < 1 || k > E) throw new Error(`top-${k} of ${E} experts`);
  const idx = new Int32Array(N * k),
    gates = new Float32Array(N * k),
    nk = backend().kernels;
  if (nk) nk.topkGate(logits.data, idx, gates, N, E, k);
  else
    for (let r = 0; r < N; r++) {
      const row = logits.data.subarray(r * E, (r + 1) * E),
        at = r * k;
      for (let j = 0; j < k; j++) {
        let best = -1;
        for (let c = 0; c < E; c++) if (!idx.subarray(at, at + j).includes(c) && (best < 0 || row[c]! > row[best]!)) best = c;
        idx[at + j] = best;
      }
      let m = -Infinity,
        s = 0;
      for (let j = 0; j < k; j++) m = Math.max(m, row[idx[at + j]!]!);
      for (let j = 0; j < k; j++) s += gates[at + j] = Math.exp(row[idx[at + j]!]! - m);
      for (let j = 0; j < k; j++) gates[at + j]! /= s;
    }
  const out = op(gates, [N, k], [logits], (g) => {
    const gl = logits.ensureGrad();
    if (nk) return nk.topkGateBack(gl, g, gates, idx, N, E, k);
    for (let r = 0; r < N; r++) {
      let dot = 0;
      for (let j = 0; j < k; j++) dot += g[r * k + j]! * gates[r * k + j]!;
      for (let j = 0; j < k; j++) gl[r * E + idx[r * k + j]!]! += gates[r * k + j]! * (g[r * k + j]! - dot);
    }
  });
  return { gates: out, idx };
};

/** Rows `rows` of `src` [N, D] -> [rows.length, D]. */
export const gatherRows = (src: Tensor, rows: Int32Array) => {
  const D = src.shape[1]!,
    out = new Float32Array(rows.length * D),
    k = backend().kernels;
  if (k) k.gather(out, src.data, rows, D);
  else rows.forEach((r, i) => out.set(src.data.subarray(r * D, (r + 1) * D), i * D));
  return op(out, [rows.length, D], [src], (g) => {
    const gs = src.ensureGrad();
    if (k) return k.scatterAdd(gs, g, rows, D);
    rows.forEach((r, i) => {
      for (let d = 0; d < D; d++) gs[r * D + d]! += g[i * D + d]!;
    });
  });
};

/** One expert's share of the output: out[rows[i]] += gate(rows[i], slots[i]) * ys[e][i], summed over experts. `ys[e]` holds expert e's results for `rows[e]` (distinct token rows). Gradients reach both the experts and the gates. */
export const moeCombine = (gates: Tensor, ys: Tensor[], rows: Int32Array[], slots: Int32Array[], N: number) => {
  const [, K] = gates.shape as [number, number],
    D = ys[0]!.shape[1]!,
    out = new Float32Array(N * D),
    nk = backend().kernels;
  const w = rows.map((r, e) => Float32Array.from(r, (t, i) => gates.data[t * K + slots[e]![i]!]!));
  ys.forEach((y, e) => {
    if (nk) nk.combine(out, y.data, rows[e]!, w[e]!, D);
    else
      rows[e]!.forEach((t, i) => {
        for (let d = 0; d < D; d++) out[t * D + d]! += w[e]![i]! * y.data[i * D + d]!;
      });
  });
  return op(out, [N, D], [gates, ...ys], (g) => {
    const gg = gates.requiresGrad ? gates.ensureGrad() : null;
    ys.forEach((y, e) => {
      const r = rows[e]!,
        gw = new Float32Array(r.length),
        gy = y.requiresGrad ? y.ensureGrad() : new Float32Array(r.length * D);
      if (nk) nk.combineBack(gy, gw, g, y.data, r, w[e]!, D);
      else
        r.forEach((t, i) => {
          let dot = 0;
          for (let d = 0; d < D; d++) {
            gy[i * D + d]! += w[e]![i]! * g[t * D + d]!;
            dot += g[t * D + d]! * y.data[i * D + d]!;
          }
          gw[i] = dot;
        });
      if (gg) r.forEach((t, i) => (gg[t * K + slots[e]![i]!]! += gw[i]!));
    });
  });
};
