import { expect, test } from "bun:test";
import * as T from "./index.ts";

const r = T.rng(1);
const rand = (shape: number[], rg = true) => {
  const n = shape.reduce((a, b) => a * b, 1);
  return T.tensor(
    Array.from({ length: n }, () => T.randn(r) * 0.7),
    shape,
    rg,
  );
};

/** Compare autograd against central differences for every input element. */
const gradcheck = (inputs: T.Tensor[], f: () => T.Tensor) => {
  const w = rand(f().shape, false),
    loss = () => T.sum(T.mul(f(), w));
  inputs.forEach((t) => t.zeroGrad());
  loss().backward();
  const eps = 1e-2;
  for (const t of inputs) {
    const g = t.grad!.slice();
    for (let i = 0; i < t.size; i++) {
      const o = t.data[i]!;
      t.data[i] = o + eps;
      const hi = loss().data[0]!;
      t.data[i] = o - eps;
      const lo = loss().data[0]!;
      t.data[i] = o;
      const num = (hi - lo) / (2 * eps);
      expect(Math.abs(num - g[i]!)).toBeLessThan(2e-2 * Math.max(1, Math.abs(num)));
    }
  }
};

test("add/mul broadcast", () => {
  const a = rand([3, 4]),
    b = rand([4]);
  gradcheck([a, b], () => T.mul(T.add(a, b), b));
});
test("matmul shared weight", () => {
  const a = rand([2, 3, 4]),
    b = rand([4, 5]);
  gradcheck([a, b], () => T.matmul(a, b));
});
test("matmul batched + transpose", () => {
  const a = rand([2, 3, 4]),
    b = rand([2, 3, 4]);
  gradcheck([a, b], () => T.matmul(a, T.transpose(b)));
});
test("softmax", () => {
  const a = rand([3, 5]);
  gradcheck([a], () => T.softmax(a));
});
test("gelu", () => {
  const a = rand([3, 5]);
  gradcheck([a], () => T.gelu(a));
});
test("layerNorm", () => {
  const x = rand([3, 6]),
    g = rand([6]),
    b = rand([6]);
  gradcheck([x, g, b], () => T.layerNorm(x, g, b));
});
test("embedding", () => {
  const t = rand([5, 3]);
  gradcheck([t], () => T.embedding(t, Int32Array.of(1, 4, 1, 0)));
});
test("crossEntropy", () => {
  const l = rand([4, 6]);
  gradcheck([l], () => T.crossEntropy(l, Int32Array.of(0, 5, 2, 2)));
});

test("SGD fits y = 3x + 1", () => {
  const w = T.tensor([0], [1, 1], true),
    b = T.tensor([0], [1], true);
  const x = T.tensor([-1, 0, 1, 2], [4, 1]),
    y = T.tensor([-2, 1, 4, 7], [4, 1]);
  for (let i = 0; i < 300; i++) {
    w.zeroGrad();
    b.zeroGrad();
    const d = T.sub(T.add(T.matmul(x, w), b), y);
    T.mean(T.mul(d, d)).backward();
    for (const p of [w, b]) p.data[0]! -= 0.1 * p.grad![0]!;
  }
  expect(w.data[0]).toBeCloseTo(3, 1);
  expect(b.data[0]).toBeCloseTo(1, 1);
});
