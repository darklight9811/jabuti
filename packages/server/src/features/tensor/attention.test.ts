import { expect, test } from "bun:test";
import { attention, backend, cpu, setBackend, tensor, useBackend } from "./index.ts";
import { nativeAvailable } from "./app/native.ts";

const rnd = (n: number, seed: number) => {
  let s = seed;
  return Array.from({ length: n }, () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32 - 0.5);
};

/** Output gradient fixed per element, so each output has its own weight. */
const run = (B: number, T: number, hs: number) => {
  const q = tensor(rnd(B * T * hs, 1), [B, T, hs], true),
    k = tensor(rnd(B * T * hs, 2), [B, T, hs], true),
    v = tensor(rnd(B * T * hs, 3), [B, T, hs], true);
  const w = rnd(B * T * hs, 4),
    a = attention(q, k, v);
  a.backward(Float32Array.from(w)); // seed the output gradient with fixed weights
  return { out: Array.from(a.data), dq: Array.from(q.grad!), dk: Array.from(k.grad!), dv: Array.from(v.grad!) };
};

test.skipIf(!nativeAvailable())("native fused attention: same output and gradients as the matmul/softmax/mask composition, on shapes that are not multiples of the 64-row block", () => {
  for (const [B, T, hs] of [
    [1, 5, 8],
    [2, 70, 16],
    [1, 130, 12],
  ] as const) {
    setBackend(cpu);
    const want = run(B, T, hs);
    useBackend("native");
    expect(backend().kernels?.attention).toBeDefined();
    const got = run(B, T, hs);
    setBackend(cpu);
    for (const key of ["out", "dq", "dk", "dv"] as const) {
      const err = Math.max(...want[key].map((x, i) => Math.abs(x - got[key][i]!)));
      expect(err).toBeLessThan(1e-4);
    }
  }
});

test.skipIf(!nativeAvailable())("native kernels refuse a buffer smaller than the shape says instead of writing past it", () => {
  useBackend("native");
  const be = backend();
  expect(() => be.matmul(new Float32Array(3), new Float32Array(4), new Float32Array(4), 2, 2, 2, false, false, false)).toThrow("native matmul");
  expect(() => be.kernels!.attention!(new Float32Array(8), new Float32Array(1), new Float32Array(8), new Float32Array(8), new Float32Array(8), 1, 2, 4, 0.5)).toThrow("lse");
  setBackend(cpu);
});
