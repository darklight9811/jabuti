import { expect, test } from "bun:test";
import { unlink } from "node:fs/promises";
import { GPT, getWeights } from "../model/index.ts";
import { loadCheckpoint, saveCheckpoint, train } from "./index.ts";

const cfg = { vocab: 8, ctx: 8, dim: 16, heads: 2, layers: 1 };
// repeating pattern 0..7: next token is fully predictable
const seq = Int32Array.from({ length: 9 }, (_, i) => i % 8);
const batch = { x: seq.slice(0, 8), y: seq.slice(1, 9), B: 1, T: 8 };

test("overfits a tiny pattern", () => {
  const m = new GPT(cfg);
  const loss = train({ model: m, next: () => batch, steps: 150, lr: 3e-3 });
  expect(loss).toBeLessThan(0.3);
});

test("checkpoint round-trips", async () => {
  const m = new GPT(cfg, 5),
    p = `${process.env.TEMP ?? "/tmp"}/jabuti-test.ckpt`;
  await saveCheckpoint(p, m, 42);
  const c = await loadCheckpoint(p);
  expect(c.step).toBe(42);
  expect(getWeights(c.model)).toEqual(getWeights(m));
  await unlink(p);
});
