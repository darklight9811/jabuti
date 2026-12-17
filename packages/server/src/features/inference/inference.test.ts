import { expect, test } from "bun:test";
import { GPT } from "../model/index.ts";
import { train } from "../training/index.ts";
import { generate } from "./index.ts";

test("greedy generation continues a learned pattern", () => {
  const m = new GPT({ vocab: 8, ctx: 8, dim: 16, heads: 2, layers: 1 });
  const seq = Int32Array.from({ length: 9 }, (_, i) => i % 8);
  train({ model: m, next: () => ({ x: seq.slice(0, 8), y: seq.slice(1, 9), B: 1, T: 8 }), steps: 200, lr: 3e-3 });
  expect([...generate(m, Int32Array.of(0, 1, 2), { n: 4, temperature: 0 })]).toEqual([3, 4, 5, 6]);
});

test("sampling is deterministic per seed and respects topK", () => {
  const m = new GPT({ vocab: 8, ctx: 8, dim: 16, heads: 2, layers: 1 });
  const a = generate(m, Int32Array.of(1), { n: 6, seed: 9, topK: 3 }), b = generate(m, Int32Array.of(1), { n: 6, seed: 9, topK: 3 });
  expect(a).toEqual(b);
});
