import { expect, test } from "bun:test";
import { GPT } from "../model/index.ts";
import { AdamW, applyGrads, computeGrads } from "../training/index.ts";
import { backend, cpu, matmul, setBackend, sum, Tensor, useBackend } from "./index.ts";
import { nativeAvailable } from "./app/native.ts";

// An independent oracle: every finite non-negative value of each format, from its bit layout, and the nearest one with ties to the even code.
const table = (ebits: number, mbits: number, bias: number, skipTop: boolean) => {
  const out: { v: number; code: number }[] = [];
  for (let E = 0; E < 2 ** ebits - (skipTop ? 0 : 1); E++)
    for (let m = 0; m < 2 ** mbits; m++) {
      if (skipTop && E === 2 ** ebits - 1 && m === 2 ** mbits - 1) continue; // E4M3 keeps only NaN there
      out.push({ v: E === 0 ? (m / 2 ** mbits) * 2 ** (1 - bias) : (1 + m / 2 ** mbits) * 2 ** (E - bias), code: E * 2 ** mbits + m });
    }
  return out;
};
const formats = [
  { fmt: 0 as const, t: table(4, 3, 7, true), max: 448 },
  { fmt: 1 as const, t: table(5, 2, 15, false), max: 57344 },
];
const nearest = (t: { v: number; code: number }[], x: number) => {
  let best = t[0]!;
  for (const c of t) {
    const d = Math.abs(c.v - x),
      bd = Math.abs(best.v - x);
    if (d < bd || (d === bd && c.code % 2 === 0 && best.code % 2 === 1)) best = c;
  }
  return best.v;
};
const fq = (x: Float32Array, rows: number, cols: number, tr: number, tc: number, fmt: 0 | 1) => {
  const o = new Float32Array(x.length);
  backend().kernels!.fq(o, x, rows, cols, tr, tc, fmt);
  return o;
};
const rnd = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

test.skipIf(!nativeAvailable())("rounding to E4M3 and E5M2 picks the nearest representable value, ties to even", () => {
  useBackend("native");
  const r = rnd(5);
  for (const { fmt, t, max } of formats) {
    // one tile whose largest magnitude is the format maximum, so the scale is exactly 1 and the output is the plain rounding of the input
    const x = Float32Array.from({ length: 4000 }, (_, i) => (i === 0 ? max : (r() < 0.5 ? -1 : 1) * Math.exp(r() * 18 - 12) * (max / 400)));
    for (let i = 1; i < x.length; i++) x[i] = Math.max(-max, Math.min(max, x[i]!));
    const y = fq(x, 1, x.length, 1, x.length, fmt);
    for (let i = 0; i < x.length; i++) expect(Math.abs(y[i]!)).toBe(nearest(t, Math.abs(x[i]!)));
    expect(Array.from(fq(y, 1, y.length, 1, y.length, fmt))).toEqual(Array.from(y)); // already representable: unchanged
  }
  setBackend(cpu);
});

test.skipIf(!nativeAvailable())("per-tile scales keep small values accurate next to a huge outlier in another tile", () => {
  useBackend("native");
  const r = rnd(9),
    rows = 4,
    cols = 256,
    x = Float32Array.from({ length: rows * cols }, () => (r() - 0.5) * 2e-3);
  x[3] = 3e5; // first 128-wide tile of row 0 is blown up, every other tile is tiny
  const y = fq(x, rows, cols, 1, 128, 0);
  for (let i = 128; i < x.length; i++) if (Math.abs(x[i]!) > 1e-4) expect(Math.abs(y[i]! - x[i]!) / Math.abs(x[i]!)).toBeLessThan(0.07); // within half an E4M3 step
  const flat = fq(x, 1, x.length, 1, x.length, 0); // one scale for everything would flush them
  expect(flat.slice(128).filter((v, i) => Math.abs(x[128 + i]!) > 1e-4 && v === 0).length).toBeGreaterThan(0);
  // tiles that do not divide the matrix, and the columns-wise tiles used for weight gradients
  const odd = fq(
    Float32Array.from({ length: 5 * 7 }, (_, i) => Math.sin(i) * 3),
    5,
    7,
    2,
    3,
    1,
  );
  expect(odd.every(Number.isFinite)).toBe(true);
  setBackend(cpu);
});

const batch = (V: number, B: number, T: number) => ({ x: Int32Array.from({ length: B * T }, (_, i) => (i * 7) % V), y: Int32Array.from({ length: B * T }, (_, i) => (i * 5 + 1) % V), B, T });
const cos = (a: Float32Array, b: Float32Array) => {
  let d = 0,
    na = 0,
    nb = 0;
  for (let i = 0; i < a.length; i++) {
    d += a[i]! * b[i]!;
    na += a[i]! ** 2;
    nb += b[i]! ** 2;
  }
  return d / Math.sqrt(na * nb);
};

test.skipIf(!nativeAvailable())("an FP8 step lands close to the f32 step, and an FP8 run trains", () => {
  const cfg = { vocab: 60, ctx: 32, dim: 128, heads: 4, layers: 2 },
    b = batch(60, 4, 24);
  const m = new GPT(cfg, 3);
  useBackend("native");
  const want = computeGrads(m, b);
  useBackend("native-fp8");
  const got = computeGrads(m, b);
  expect(got.loss).not.toBe(want.loss); // really quantized
  expect(Math.abs(got.loss - want.loss) / want.loss).toBeLessThan(0.02);
  expect(cos(got.grads, want.grads)).toBeGreaterThan(0.97);

  const run = (id: string) => {
    const mm = new GPT(cfg, 3),
      opt = new AdamW({ lr: 5e-3 });
    useBackend(id);
    let loss = 0;
    for (let s = 0; s < 40; s++) {
      const r = computeGrads(mm, b);
      applyGrads(mm, opt, r.grads, 5e-3);
      loss = r.loss;
    }
    return loss;
  };
  const f32 = run("native"),
    f8 = run("native-fp8");
  setBackend(cpu);
  expect(f8).toBeLessThan(Math.log(60) - 1.5); // learned
  expect(Math.abs(f8 - f32)).toBeLessThan(0.35 * f32 + 0.2);
});

import { cudaFp8Available } from "./app/cuda.ts";

test.skipIf(!cudaFp8Available())("cuda-fp8 tensor-core matmul tracks f32 cuda on awkward shapes, forward and both gradients", () => {
  const r = (n: number, s: number) => {
    let x = s;
    return Float32Array.from({ length: n }, () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 2);
  };
  const run = (id: string, M: number, K: number, N: number) => {
    useBackend(id);
    const a = new Tensor(r(M * K, 1), [M, K], true),
      b = new Tensor(r(K * N, 2), [K, N], true),
      d = backend().dev!;
    d.begin([a, b]);
    const y = matmul(a, b);
    sum(y).backward();
    const out = d.download(y);
    d.end();
    return [out, a.grad!, b.grad!] as const;
  };
  const cos = (x: Float32Array, y: Float32Array) => {
    let d = 0,
      p = 0,
      q = 0;
    x.forEach((v, i) => {
      d += v * y[i]!;
      p += v * v;
      q += y[i]! * y[i]!;
    });
    return d / Math.sqrt(p * q);
  };
  for (const [M, K, N] of [
    [40, 70, 50],
    [513, 300, 97],
    [256, 256, 256],
  ] as const) {
    const f = run("cuda", M, K, N),
      g = run("cuda-fp8", M, K, N);
    f.forEach((v, i) => expect(cos(v, g[i]!)).toBeGreaterThan(0.998));
  }
  setBackend(cpu);
});

test.skipIf(!cudaFp8Available())("cuda-fp8 scales every 128 values of K, so activations far outside the row's range only cost their own chunk", () => {
  const r = (n: number, s: number) => {
    let x = s;
    return Float32Array.from({ length: n }, () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 2);
  };
  const M = 256,
    K = 2048,
    N = 128,
    A = r(M * K, 1),
    B = r(K * N, 2);
  for (let m = 0; m < M; m++) {
    // huge activations the weights ignore: they can only hurt by stretching the scale
    const k1 = (m * 37) % K,
      k2 = (m * 91 + 700) % K;
    A[m * K + k1]! *= 1e5;
    A[m * K + k2]! *= 5e4;
    for (let n = 0; n < N; n++) {
      B[k1 * N + n] = 0;
      B[k2 * N + n] = 0;
    }
  }
  const run = (id: string) => {
    useBackend(id);
    const a = new Tensor(A, [M, K]),
      b = new Tensor(B, [K, N]),
      d = backend().dev!;
    d.begin([a, b]);
    const o = d.download(matmul(a, b));
    d.end();
    return o;
  };
  const f = run("cuda"),
    g = run("cuda-fp8");
  let e = 0,
    n = 0;
  f.forEach((v, i) => {
    e += (v - g[i]!) ** 2;
    n += v * v;
  });
  setBackend(cpu);
  expect(Math.sqrt(e / n)).toBeLessThan(0.09); // one scale per whole row measured 0.134 here, per 128 measures 0.050
});
