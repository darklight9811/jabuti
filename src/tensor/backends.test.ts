import { expect, test } from "bun:test";
import { backend, backends, blocked, cpu, randn, rng, setBackend, useBackend } from "./index.ts";

test("blocked matches cpu for every transpose/accumulate combination and awkward sizes", () => {
  const r = rng(2);
  for (const [M, K, N] of [[1, 1, 1], [3, 5, 7], [8, 13, 4], [17, 4, 9]])
    for (const ta of [false, true]) for (const tb of [false, true]) for (const acc of [false, true]) {
      const a = Float32Array.from({ length: M * K }, () => randn(r)), b = Float32Array.from({ length: K * N }, () => randn(r)), seed = Float32Array.from({ length: M * N }, () => randn(r));
      const x = seed.slice(), y = seed.slice();
      cpu.matmul(x, a, b, M, K, N, ta, tb, acc); blocked.matmul(y, a, b, M, K, N, ta, tb, acc);
      x.forEach((v, i) => expect(Math.abs(v - y[i]!)).toBeLessThan(1e-4));
    }
});

test("registry: backends are selectable by name, unknown names are refused", () => {
  expect(backends().map((b) => b.id)).toEqual(["cpu", "blocked"]);
  const prev = backend();
  expect(useBackend("blocked").id).toBe("blocked");
  expect(backend().id).toBe("blocked");
  expect(() => useBackend("cuda")).toThrow("unknown backend");
  setBackend(prev);
});
