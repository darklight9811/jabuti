import { expect, test } from "bun:test";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodePayload, encodePayload } from "../distributed/helpers/codecs.ts";
import { getWeights, GPT } from "../model/index.ts";
import { rng, randn } from "../tensor/index.ts";
import { AdamW, applyGrads, computeGrads, loadCheckpoint, quantizeCheckpoint, saveCheckpoint } from "./index.ts";

const cfg = { vocab: 32, ctx: 8, dim: 16, heads: 2, layers: 3 };
const batch = (seed = 1) => {
  const r = rng(seed),
    x = Int32Array.from({ length: 16 }, () => Math.floor(r() * 32)),
    y = Int32Array.from({ length: 16 }, () => Math.floor(r() * 32));
  return { x, y, B: 2, T: 8 };
};
const nodes = (t: any) => {
  const seen = new Set();
  const v = (n: any) => {
    if (seen.has(n)) return;
    seen.add(n);
    n.parents.forEach(v);
  };
  v(t);
  return seen.size;
};

test("activation checkpointing: identical loss and gradients, far fewer graph nodes kept", () => {
  const a = new GPT(cfg, 3),
    b = new GPT({ ...cfg, checkpoint: true }, 3),
    bt = batch();
  const ra = computeGrads(a, bt),
    rb = computeGrads(b, bt);
  expect(rb.loss).toBeCloseTo(ra.loss, 6);
  ra.grads.forEach((g, i) => expect(Math.abs(g - rb.grads[i]!)).toBeLessThan(1e-5));
  const keep = (m: GPT) => nodes(m.forward(bt.x, 2, 8));
  expect(keep(b)).toBeLessThan(keep(a) * 0.5);
});

test("checkpointing also works when the block input needs no grad (LoRA on a frozen base)", () => {
  const lora = { rank: 2, alpha: 4, targets: ["q", "v"] as ("q" | "v")[] },
    a = new GPT({ ...cfg, lora }, 3),
    b = new GPT({ ...cfg, lora, checkpoint: true }, 3);
  [a, b].forEach((m) =>
    m.trainable.forEach(({ t }) =>
      t.data.forEach((_, i) => {
        if (i % 3 === 0) t.data[i] = 0.05;
      }),
    ),
  );
  const ra = computeGrads(a, batch()),
    rb = computeGrads(b, batch());
  expect(rb.grads.length).toBe(ra.grads.length);
  expect(rb.grads.some((g) => g !== 0)).toBe(true);
  ra.grads.forEach((g, i) => expect(Math.abs(g - rb.grads[i]!)).toBeLessThan(1e-5));
});

test("bf16 transport: half the bytes, ~3 digits, NaN survives", () => {
  const r = rng(4),
    x = Float32Array.from({ length: 500 }, () => randn(r) * 100);
  const p = encodePayload("bf16", x),
    y = decodePayload(p);
  expect(p.bytes.length).toBe(1000);
  x.forEach((v, i) => expect(Math.abs(v - y[i]!)).toBeLessThanOrEqual(Math.abs(v) * 0.01 + 1e-12));
  expect(Number.isNaN(decodePayload(encodePayload("bf16", Float32Array.of(NaN)))[0])).toBe(true);
});

test("int8 checkpoint: ~4x smaller, loads transparently, model still behaves", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-q-")),
    m = new GPT({ ...cfg, layers: 2, dim: 32 }, 5),
    bt = batch();
  await saveCheckpoint(join(dir, "a.ckpt"), m, 7, { tokenizer: "text/bytes" });
  await quantizeCheckpoint(join(dir, "a.ckpt"), join(dir, "q.ckpt"));
  expect(statSync(join(dir, "q.ckpt")).size).toBeLessThan(statSync(join(dir, "a.ckpt")).size * 0.3);
  const q = await loadCheckpoint(join(dir, "q.ckpt"));
  expect(q.step).toBe(7);
  expect((q as any).tokenizer).toBe("text/bytes");
  expect(Math.abs(computeGrads(q.model, bt).loss - computeGrads(m, bt).loss)).toBeLessThan(0.02);
  expect(getWeights(q.model).length).toBe(getWeights(m).length);
});

test("distillation: the student moves toward the teacher's distribution (soft loss falls), alpha=1 equals plain training", () => {
  const teacher = new GPT(cfg, 9);
  teacher.params[0]!.t.data.forEach((v, i, d) => (d[i] = v * 40)); // peaky teacher so there is something to learn (a near-uniform one is already matched)
  const student = new GPT(cfg, 2),
    bt = batch(2),
    opt = new AdamW({ lr: 1e-2 });
  const plain = computeGrads(new GPT(cfg, 2), bt).loss,
    same = computeGrads(new GPT(cfg, 2), bt, { teacher, alpha: 1, temp: 2 }).loss;
  expect(same).toBeCloseTo(plain, 5);
  const kd = { teacher, alpha: 0, temp: 2 },
    first = computeGrads(student, bt, kd).loss;
  let last = first;
  for (let i = 0; i < 40; i++) {
    const r = computeGrads(student, bt, kd);
    applyGrads(student, opt, r.grads, 1e-2);
    last = r.loss;
  }
  expect(last).toBeLessThan(first * 0.85);
});

test("low memory: head checkpointing + micro-batches give the same loss and gradients, with a much smaller graph", () => {
  const a = new GPT({ ...cfg, heads: 4 }, 3),
    b = new GPT({ ...cfg, heads: 4, checkpoint: true, headCheckpoint: true, microBatch: 1 }, 3),
    bt = batch();
  const ra = computeGrads(a, bt),
    rb = computeGrads(b, bt);
  expect(rb.loss).toBeCloseTo(ra.loss, 5);
  ra.grads.forEach((g, i) => expect(Math.abs(g - rb.grads[i]!)).toBeLessThan(1e-5));
  expect(nodes(b.forward(bt.x, 2, 8))).toBeLessThan(nodes(a.forward(bt.x, 2, 8)) * 0.4);
});

const same = (a: { loss: number; grads: Float32Array }, b: { loss: number; grads: Float32Array }, tol = 1e-5) => {
  expect(b.loss).toBeCloseTo(a.loss, 5);
  a.grads.forEach((g, i) => expect(Math.abs(g - b.grads[i]!)).toBeLessThan(tol));
};
const lean = { checkpoint: true, headCheckpoint: true, microBatch: 1, lossChunk: 5 };

test("low memory covers MLA: heads rebuild their latent projections and gradients still match", () => {
  const mla = { kvRank: 8, qRank: 8 };
  same(computeGrads(new GPT({ ...cfg, heads: 4, mla }, 3), batch()), computeGrads(new GPT({ ...cfg, heads: 4, mla, ...lean }, 3), batch()));
});

test("low memory covers MoE: head checkpoints and sliced loss (no block checkpoint) match, balance term included", () => {
  const moe = { experts: 3, topk: 2 },
    { checkpoint: _c, microBatch: _m, ...noBlock } = lean;
  same(computeGrads(new GPT({ ...cfg, heads: 4, moe }, 3), batch()), computeGrads(new GPT({ ...cfg, heads: 4, moe, ...noBlock }, 3), batch()));
});

test("the loss in slices equals the whole loss, with and without distillation", () => {
  const teacher = new GPT({ ...cfg, dim: 24, heads: 2 }, 8),
    kd = { teacher, alpha: 0.4, temp: 2 };
  same(computeGrads(new GPT(cfg, 3), batch()), computeGrads(new GPT({ ...cfg, lossChunk: 5 }, 3), batch()));
  same(computeGrads(new GPT(cfg, 3), batch(), kd), computeGrads(new GPT({ ...cfg, lossChunk: 5 }, 3), batch(), kd));
  same(computeGrads(new GPT(cfg, 3), batch(), kd), computeGrads(new GPT({ ...cfg, ...lean }, 3), batch(), kd)); // everything at once
});
