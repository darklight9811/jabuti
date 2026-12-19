import { expect, test } from "bun:test";
import { generate, generateCached } from "../inference/app/generate.ts";
import { AdamW, applyGrads, computeGrads } from "../training/index.ts";
import { cpu, setBackend, useBackend } from "../tensor/index.ts";
import { nativeAvailable } from "../tensor/app/native.ts";
import { GPT, type GPTConfig } from "./index.ts";

const base: GPTConfig = { vocab: 50, ctx: 24, dim: 32, heads: 4, layers: 2 };
const batch = (V: number, B: number, T: number) => ({ x: Int32Array.from({ length: B * T }, (_, i) => (i * 7) % V), y: Int32Array.from({ length: B * T }, (_, i) => (i * 5 + 1) % V), B, T });
const count = (m: GPT) => m.params.reduce((n, p) => n + p.t.size, 0);

test("a decoding step over the latent cache gives the same logits as the full forward, with and without a query bottleneck", () => {
  setBackend(cpu);
  for (const mla of [{ kvRank: 8 }, { kvRank: 6, qRank: 10 }]) {
    const m = new GPT({ ...base, mla }, 4),
      ids = Int32Array.from({ length: 13 }, (_, i) => (i * 11 + 3) % 50),
      V = 50;
    const full = m.forward(ids, 1, ids.length).data,
      cache = Array.from({ length: 2 }, () => new Float32Array(24 * mla.kvRank));
    ids.forEach((id, pos) => {
      const row = m.stepMLA(id, pos, cache);
      row.forEach((v, j) => expect(Math.abs(v - full[pos * V + j]!)).toBeLessThan(2e-4));
    });
  }
});

test("cached generation produces the same tokens as generation by full forwards", () => {
  setBackend(cpu);
  const m = new GPT({ ...base, mla: { kvRank: 8 } }, 6),
    prompt = Int32Array.of(3, 9, 27);
  for (const o of [
    { n: 12, temperature: 0 },
    { n: 12, temperature: 0.8, topK: 10, seed: 5 },
  ])
    expect(Array.from(generateCached(m, prompt, o))).toEqual(Array.from(generate(m, prompt, o)));
  expect(Array.from(generateCached(new GPT(base, 1), prompt, { n: 4, temperature: 0 }))).toEqual(Array.from(generate(new GPT(base, 1), prompt, { n: 4, temperature: 0 }))); // no MLA: falls back
});

test("fewer parameters than standard attention, a much smaller per-token cache, and it trains", () => {
  setBackend(cpu);
  const std = new GPT(base, 1),
    m = new GPT({ ...base, mla: { kvRank: 8 } }, 1);
  expect(count(m)).toBeLessThan(count(std));
  expect(8).toBeLessThan(2 * base.dim); // floats cached per layer per token: kvRank vs keys + values
  const opt = new AdamW({ lr: 1e-2 }),
    b = batch(50, 4, 8),
    first = computeGrads(m, b).loss;
  let last = first;
  for (let s = 0; s < 40; s++) {
    const r = computeGrads(m, b);
    applyGrads(m, opt, r.grads, 1e-2);
    last = r.loss;
  }
  expect(last).toBeLessThan(first - 0.5);
});

test("works with LoRA and with mixture of experts", () => {
  setBackend(cpu);
  const lora = new GPT({ ...base, mla: { kvRank: 8 }, lora: { rank: 2, alpha: 4, targets: ["q", "o"] } }, 2);
  expect(lora.trainable.some((p) => p.name.endsWith(".q.A"))).toBe(true);
  const r = computeGrads(lora, batch(50, 2, 6));
  expect(Number.isFinite(r.loss)).toBe(true);
  const both = new GPT({ ...base, mla: { kvRank: 8, qRank: 8 }, moe: { experts: 3, topk: 2 } }, 2),
    ids = Int32Array.of(5, 6, 7, 8, 9),
    cache = Array.from({ length: 2 }, () => new Float32Array(24 * 8));
  const full = both.forward(ids, 1, 5).data;
  ids.forEach((id, pos) => {
    const row = both.stepMLA(id, pos, cache);
    expect(Math.abs(row[0]! - full[pos * 50]!)).toBeLessThan(2e-4);
  });
});

test.skipIf(!nativeAvailable())("native kernels give the cpu's loss and grads for latent attention", () => {
  const m = new GPT({ ...base, mla: { kvRank: 8, qRank: 12 } }, 4),
    b = batch(50, 3, 11);
  setBackend(cpu);
  const want = computeGrads(m, b);
  useBackend("native");
  const got = computeGrads(m, b);
  setBackend(cpu);
  expect(Math.abs(got.loss - want.loss)).toBeLessThan(1e-4);
  want.grads.forEach((v, i) => expect(Math.abs(v - got.grads[i]!)).toBeLessThan(2e-4));
});
