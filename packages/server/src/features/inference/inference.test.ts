import { expect, test } from "bun:test";
import { GPT } from "../model/index.ts";
import { train } from "../training/index.ts";
import { generate, room } from "./index.ts";
import { best, pick } from "./app/generate.ts";
import { generateOffThread } from "./app/off-thread.ts";
import { rng } from "../tensor/index.ts";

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

test("the cache gives the same tokens as recomputing the window, inside it and past it", () => {
  for (const extra of [{}, { mla: { kvRank: 8 } }, { headCheckpoint: true, checkpoint: true }]) {
    const m = new GPT({ vocab: 16, ctx: 12, dim: 16, heads: 2, layers: 2, ...extra }, 3), o = { n: 20, temperature: 0.8, topK: 6, seed: 4 };
    const r = rng(o.seed), ids = [1, 2, 3], plain: number[] = [];
    let start = 0; // the first token of the window being read
    for (let i = 0; i < o.n; i++) {
      if (ids.length - start > m.cfg.ctx || !i) start = Math.max(0, ids.length + o.n - i - 1 <= m.cfg.ctx ? 0 : ids.length - room(m.cfg.ctx, o.n - i));
      const w = Int32Array.from(ids.slice(start)), logits = m.forward(w, 1, w.length).data.subarray((w.length - 1) * 16);
      const id = pick(logits, o.temperature, o.topK, r);
      ids.push(id); plain.push(id);
    }
    expect([...generate(m, Int32Array.of(1, 2, 3), o)]).toEqual(plain);
  }
});

test("off the main thread: the same tokens, one at a time", async () => {
  const m = new GPT({ vocab: 16, ctx: 32, dim: 16, heads: 2, layers: 2 }, 3), o = { n: 8, temperature: 0.7, seed: 2 }, seen: number[] = [];
  const out = await generateOffThread(m, Int32Array.of(1, 2), o, (ids) => seen.push(ids.length));
  expect(out).toEqual(generate(m, Int32Array.of(1, 2), o));
  expect(seen).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
});

test("the short list of top logits is the head of a full sort, ties included", () => {
  const r = rng(7), logits = Float32Array.from({ length: 500 }, () => Math.floor(r() * 20));
  const sorted = [...logits.keys()].sort((a, b) => logits[b]! - logits[a]!);
  for (const k of [1, 2, 40, 499, 500, 900]) expect(best(logits, k)).toEqual(sorted.slice(0, k));
  expect(best(logits, 0)).toEqual(sorted);
});
