import { expect, test } from "bun:test";
import { crossEntropy } from "../tensor/index.ts";
import { GPT, getGrads, getWeights, setWeights, widen } from "./index.ts";

const cfg = { vocab: 20, ctx: 8, dim: 16, heads: 2, layers: 2 };
const ids = Int32Array.from({ length: 16 }, (_, i) => (i * 7) % 20);

test("initial loss ~ ln(vocab) and every param gets gradient", () => {
  const m = new GPT(cfg),
    logits = m.forward(ids, 2, 8);
  expect(logits.shape).toEqual([16, 20]);
  const loss = crossEntropy(
    logits,
    ids.map((x) => (x + 1) % 20),
  );
  expect(Math.abs(loss.data[0]! - Math.log(20))).toBeLessThan(0.3);
  loss.backward();
  for (const { name, t } of m.params)
    expect(
      t.grad!.some((g) => g !== 0),
      name,
    ).toBe(true);
  expect(getGrads(m).length).toBe(getWeights(m).length);
});

test("causal: changing a later token leaves earlier logits unchanged", () => {
  const m = new GPT(cfg),
    a = m.forward(ids.slice(0, 8), 1, 8).data.slice();
  const ids2 = ids.slice(0, 8);
  ids2[7] = (ids2[7]! + 1) % 20;
  const b = m.forward(ids2, 1, 8).data;
  for (let i = 0; i < 7 * 20; i++) expect(b[i]).toBeCloseTo(a[i]!, 5);
});

test("same seed -> same weights; set/get round-trips", () => {
  expect(getWeights(new GPT(cfg, 3))).toEqual(getWeights(new GPT(cfg, 3)));
  const m = new GPT(cfg, 1),
    w = getWeights(new GPT(cfg, 2));
  setWeights(m, w);
  expect(getWeights(m)).toEqual(w);
});

test("rope: no position table, the cached step matches the full pass, and it trains", () => {
  const cfg = { vocab: 32, ctx: 12, dim: 16, heads: 2, layers: 2, rope: true },
    m = new GPT(cfg),
    ids = Int32Array.from([1, 5, 9, 2, 7, 3]);
  expect(m.params.some((p) => p.name === "wpe")).toBe(false);
  const full = m.forward(ids, 1, ids.length).data,
    cache = m.newCache();
  let last = m.step(ids.slice(0, 3), cache);
  for (let i = 3; i < ids.length; i++) last = m.step(ids.slice(i, i + 1), cache);
  last.forEach((x, j) => expect(x).toBeCloseTo(full[(ids.length - 1) * cfg.vocab + j]!, 4));
  // the same tokens in another order: positions reach the attention, or the last row would not care
  const other = m.forward(Int32Array.from([5, 1, 9, 2, 7, 3]), 1, 6).data;
  expect(Math.abs(other[5 * 32]! - full[5 * 32]!)).toBeGreaterThan(1e-6);
  const loss = crossEntropy(m.forward(ids, 1, ids.length), Int32Array.from([5, 9, 2, 7, 3, 1]));
  loss.backward();
  expect(m.trainable.every((p) => p.t.grad!.every(Number.isFinite))).toBe(true);
});

test("local attention: far tokens stop mattering, the cached step still matches, and a widened model reads the old window alike", () => {
  const m = new GPT({ vocab: 32, ctx: 12, dim: 16, heads: 2, layers: 2, rope: true, span: 3 }, 2);
  const ids = Int32Array.from({ length: 10 }, (_, i) => (i * 7) % 32);
  const full = m.forward(ids, 1, 10).data.slice(-32);
  const cache = m.newCache();
  let last = m.step(ids.subarray(0, 6), cache);
  for (let i = 6; i < 10; i++) last = m.step(ids.subarray(i, i + 1), cache);
  last.forEach((v, i) => expect(v).toBeCloseTo(full[i]!, 4));
  // two layers of span 3 reach 6 tokens back: the first one is out of the last one's sight
  const far = ids.slice();
  far[0] = (far[0]! + 1) % 32;
  m.forward(far, 1, 10)
    .data.slice(-32)
    .forEach((v, i) => expect(v).toBeCloseTo(full[i]!, 5));
  for (const rope of [true, false]) {
    const a = new GPT({ vocab: 32, ctx: 12, dim: 16, heads: 2, layers: 2, rope }, 3),
      b = widen(a, 30);
    expect(b.cfg.ctx).toBe(30);
    b.forward(ids, 1, 10).data.forEach((v, i) => expect(v).toBeCloseTo(a.forward(ids, 1, 10).data[i]!, 5));
  }
});
