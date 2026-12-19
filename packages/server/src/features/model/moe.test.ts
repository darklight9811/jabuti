import { expect, test } from "bun:test";
import { AdamW, applyGrads, computeGrads } from "../training/index.ts";
import { cpu, setBackend, useBackend } from "../tensor/index.ts";
import { nativeAvailable } from "../tensor/app/native.ts";
import { GPT, type GPTConfig } from "./index.ts";

const base: GPTConfig = { vocab: 50, ctx: 16, dim: 32, heads: 2, layers: 2 };
const batch = (V: number, B: number, T: number) => ({ x: Int32Array.from({ length: B * T }, (_, i) => (i * 7) % V), y: Int32Array.from({ length: B * T }, (_, i) => (i * 5 + 1) % V), B, T });

test("with identical experts a routed model is the dense model, whatever the router says", () => {
  setBackend(cpu);
  const dense = new GPT(base, 5),
    moe = new GPT({ ...base, moe: { experts: 3, topk: 2 } }, 9),
    x = batch(50, 2, 9).x;
  const by = new Map(dense.params.map((p) => [p.name, p.t.data]));
  for (const { name, t } of moe.params) {
    const m = /^(\d+)\.e\d+\.(w1|b1|w2|b2)$/.exec(name);
    const src = m ? by.get(`${m[1]}.${m[2]}`) : by.get(name);
    if (src) t.data.set(src);
  }
  const want = dense.forward(x, 2, 9).data,
    got = moe.forward(x, 2, 9).data;
  want.forEach((v, i) => expect(Math.abs(v - got[i]!)).toBeLessThan(1e-4));
  expect(moe.aux).not.toBeNull();
});

test("gradients of the router and the experts match finite differences", () => {
  setBackend(cpu);
  const cfg = { ...base, layers: 1, moe: { experts: 4, topk: 2, aux: 0 } },
    b = batch(50, 2, 8);
  const m = new GPT(cfg, 2); // a wide router keeps the top-k choice away from ties, which would make a finite difference jump
  m.params.find((p) => p.name === "0.router")!.t.data.forEach((v, i, a) => (a[i] = v * 40));
  const { grads } = computeGrads(m, b),
    offs = new Map<string, number>();
  let o = 0;
  for (const p of m.params) {
    offs.set(p.name, o);
    o += p.t.size;
  }
  const loss = () => computeGrads(m, b).loss;
  const top = (name: string) => {
    const n = m.params.find((p) => p.name === name)!.t.size,
      g = grads.subarray(offs.get(name)!, offs.get(name)! + n);
    return g.reduce((b, v, i) => (Math.abs(v) > Math.abs(g[b]!) ? i : b), 0);
  };
  for (const [name, i] of [
    ["0.router", top("0.router")],
    ["0.router", 40],
    ["0.e1.w1", top("0.e1.w1")],
    ["0.e2.w2", top("0.e2.w2")],
    ["0.0.q", top("0.0.q")],
  ] as const) {
    const t = m.params.find((p) => p.name === name)!.t,
      v = t.data[i]!,
      eps = 4e-3;
    t.data[i] = v + eps;
    const hi = loss();
    t.data[i] = v - eps;
    const lo = loss();
    t.data[i] = v;
    const fd = (hi - lo) / (2 * eps),
      an = grads[offs.get(name)! + i]!;
    expect(Math.abs(fd - an)).toBeLessThan(3e-4 + 0.05 * Math.abs(fd));
  }
});

test("the balance loss trains the router and the model still learns", () => {
  setBackend(cpu);
  const m = new GPT({ ...base, layers: 1, moe: { experts: 4, topk: 1 } }, 3),
    opt = new AdamW({ lr: 1e-2 }),
    b = batch(50, 4, 8);
  const first = computeGrads(m, b);
  expect(first.grads.some((g) => g !== 0)).toBe(true);
  const aux = m.aux!.data[0]!;
  expect(aux).toBeGreaterThan(0.9); // 1 when perfectly balanced, up to the number of experts when collapsed
  let last = first.loss;
  for (let s = 0; s < 40; s++) {
    const r = computeGrads(m, b);
    applyGrads(m, opt, r.grads, 1e-2);
    last = r.loss;
  }
  expect(last).toBeLessThan(first.loss - 0.5);
});

test.skipIf(!nativeAvailable())("native routing kernels give the cpu's loss and grads", () => {
  for (const k of [1, 2, 3]) {
    const m = new GPT({ ...base, moe: { experts: 5, topk: k } }, 4),
      b = batch(50, 3, 11);
    setBackend(cpu);
    const want = computeGrads(m, b);
    useBackend("native");
    const got = computeGrads(m, b);
    setBackend(cpu);
    expect(Math.abs(got.loss - want.loss)).toBeLessThan(1e-4);
    want.grads.forEach((v, i) => expect(Math.abs(v - got.grads[i]!)).toBeLessThan(2e-4));
  }
});
