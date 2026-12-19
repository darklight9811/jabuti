import { expect, test } from "bun:test";
import { crossEntropy } from "../tensor/index.ts";
import { GPT, getGrads, getWeights, setWeights } from "./index.ts";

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
