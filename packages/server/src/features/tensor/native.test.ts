import { expect, test } from "bun:test";
import { cpu, randn, rng, setBackend, useBackend } from "./index.ts";
import { nativeAvailable } from "./app/native.ts";

test.skipIf(!nativeAvailable())("native matmul matches cpu for every transpose/accumulate combination, edge tiles, several k blocks and offset views", () => {
  const nat = useBackend("native"),
    r = rng(9);
  for (const [M, K, N] of [
    [1, 1, 1],
    [3, 5, 7],
    [6, 16, 16],
    [7, 17, 33],
    [97, 300, 40],
    [130, 70, 1100],
    [1, 256, 32],
    [1, 33, 257],
    [900, 32, 1],
    [5, 40, 1],
  ])
    for (const ta of [false, true])
      for (const tb of [false, true])
        for (const acc of [false, true]) {
          const a = Float32Array.from({ length: M * K }, () => randn(r)),
            b = Float32Array.from({ length: K * N }, () => randn(r)),
            seed = Float32Array.from({ length: M * N + 3 }, () => randn(r));
          const x = seed.slice(),
            y = seed.slice();
          cpu.matmul(x.subarray(3), a, b, M, K, N, ta, tb, acc);
          nat.matmul(y.subarray(3), a, b, M, K, N, ta, tb, acc);
          x.forEach((v, i) => expect(Math.abs(v - y[i]!)).toBeLessThan(1e-3 * Math.max(1, Math.abs(v))));
        }
  setBackend(cpu);
});

test.skipIf(!nativeAvailable())("native batched matmul equals one matmul per batch item", () => {
  const nat = useBackend("native"),
    r = rng(10),
    [M, K, N, B] = [5, 9, 7, 6];
  const a = Float32Array.from({ length: B * M * K }, () => randn(r)),
    b = Float32Array.from({ length: B * K * N }, () => randn(r));
  const want = new Float32Array(B * M * N),
    got = new Float32Array(B * M * N);
  for (let i = 0; i < B; i++) cpu.matmul(want.subarray(i * M * N, (i + 1) * M * N), a.subarray(i * M * K, (i + 1) * M * K), b.subarray(i * K * N, (i + 1) * K * N), M, K, N, false, false, false);
  nat.kernels!.matmulBatch(got, a, b, M, K, N, false, false, false, B, M * K, K * N, M * N);
  want.forEach((v, i) => expect(Math.abs(v - got[i]!)).toBeLessThan(1e-4));
  setBackend(cpu);
});
