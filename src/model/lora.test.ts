import { expect, test } from "bun:test";
import { computeGrads, AdamW, applyGrads } from "../training/index.ts";
import { GPT, getGrads, getWeights, mergeLora, paramCount, withLora, setWeights } from "./index.ts";
import { rng } from "../tensor/index.ts";

const cfg = { vocab: 12, ctx: 8, dim: 16, heads: 2, layers: 1 };
const lora = { rank: 4, alpha: 8, targets: ["q", "v", "w1"] as ("q" | "v" | "w1")[] };
const ids = Int32Array.from({ length: 8 }, (_, i) => i % 12);

test("fresh adapters are the identity; base is frozen; only adapters train", () => {
  const base = new GPT(cfg), r0 = rng(11);
  base.params.forEach((p) => p.t.data.forEach((_, i, a) => (a[i] = a[i]! + (r0() - 0.5) * 0.6))); // a "pretrained-like" base with real signal
  const m = withLora(base, lora);
  expect(m.forward(ids, 1, 8).data).toEqual(base.forward(ids, 1, 8).data);
  expect(paramCount(m, true)).toBeLessThan(paramCount(m) / 4);
  const before = getWeights(base), opt = new AdamW({ lr: 3e-2 }), batch = { x: ids, y: ids.map((x) => (x + 1) % 12), B: 1, T: 8 };
  let first = 0, last = 0;
  for (let s = 0; s < 100; s++) {
    const r = computeGrads(m, batch);
    if (!s) first = r.loss;
    last = r.loss;
    expect(getGrads(m).length).toBe(paramCount(m, true));
    applyGrads(m, opt, r.grads);
  }
  expect(last).toBeLessThan(first * 0.8);
  // base weights inside the lora model did not move
  const moved = m.params.filter((p) => !p.adapter).some((p, i) => p.t.data.some((v, j) => v !== base.params[i]!.t.data[j]));
  expect(moved).toBe(false);
  expect(getWeights(base)).toEqual(before);
});

test("merging adapters reproduces the adapted logits", () => {
  const m = withLora(new GPT(cfg), lora), r = rng(3);
  setWeights(m, Float32Array.from({ length: paramCount(m, true) }, () => (r() - 0.5) * 0.5), true);
  const merged = mergeLora(m);
  expect(merged.cfg.lora).toBeUndefined();
  const a = m.forward(ids, 1, 8).data, b = merged.forward(ids, 1, 8).data;
  a.forEach((v, i) => expect(b[i]).toBeCloseTo(v, 4));
});
