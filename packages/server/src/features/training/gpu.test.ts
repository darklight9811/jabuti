import { expect, test } from "bun:test";
import { GPT } from "../model/index.ts";
import { cpu, setBackend, useBackend } from "../tensor/index.ts";
import { cudaAvailable } from "../tensor/app/cuda.ts";
import { AdamW, applyGrads, computeGrads, evalLoss } from "./index.ts";

test.skipIf(!cudaAvailable())("a step with device-resident tensors gives the same loss and grads as the cpu", () => {
  for (const lora of [undefined, { rank: 4, alpha: 8, targets: ["q", "w1"] as ("q" | "w1")[] }]) {
    const m = new GPT({ vocab: 50, ctx: 16, dim: 32, heads: 2, layers: 2, lora }, 3),
      B = 2,
      T = 8;
    const x = Int32Array.from({ length: B * T }, (_, i) => (i * 7) % 50),
      y = Int32Array.from({ length: B * T }, (_, i) => (i * 5 + 1) % 50);
    setBackend(cpu);
    const want = computeGrads(m, { x, y, B, T });
    useBackend("cuda");
    const got = computeGrads(m, { x, y, B, T });
    setBackend(cpu);
    expect(Math.abs(got.loss - want.loss)).toBeLessThan(1e-4);
    want.grads.forEach((v, i) => expect(Math.abs(v - got.grads[i]!)).toBeLessThan(1e-4));
  }
});

test.skipIf(!cudaAvailable())("AdamW on the device follows the cpu over several steps", () => {
  const mk = () => new GPT({ vocab: 50, ctx: 16, dim: 32, heads: 2, layers: 1 }, 4),
    B = 2,
    T = 8;
  const x = Int32Array.from({ length: B * T }, (_, i) => (i * 7) % 50),
    y = Int32Array.from({ length: B * T }, (_, i) => (i * 5 + 1) % 50);
  const run = (id: "cpu" | "cuda") => {
    const m = mk(),
      opt = new AdamW({ lr: 1e-2, clip: 0.5 }); // clip small enough to bite
    useBackend(id);
    for (let s = 0; s < 5; s++) applyGrads(m, opt, computeGrads(m, { x, y, B, T }).grads, 1e-2);
    setBackend(cpu);
    return m.params.map((p) => p.t.data);
  };
  const want = run("cpu"),
    got = run("cuda");
  want.forEach((w, k) => w.forEach((v, i) => expect(Math.abs(v - got[k]![i]!)).toBeLessThan(1e-4)));
});

test.skipIf(!cudaAvailable())("the wide matmul kernel and batched launches match the cpu on shapes that are not multiples of the tile", () => {
  const m = new GPT({ vocab: 97, ctx: 40, dim: 72, heads: 2, layers: 1 }, 5),
    B = 3,
    T = 37;
  const x = Int32Array.from({ length: B * T }, (_, i) => (i * 7) % 97),
    y = Int32Array.from({ length: B * T }, (_, i) => (i * 5 + 1) % 97);
  setBackend(cpu);
  const want = computeGrads(m, { x, y, B, T });
  useBackend("cuda");
  const got = computeGrads(m, { x, y, B, T });
  setBackend(cpu);
  expect(Math.abs(got.loss - want.loss)).toBeLessThan(1e-4);
  want.grads.forEach((v, i) => expect(Math.abs(v - got.grads[i]!)).toBeLessThan(2e-4));
});

test.skipIf(!cudaAvailable())("low memory mode on the device (nested head + block checkpoints, micro-batches) matches the plain cpu step", () => {
  const cfg = { vocab: 50, ctx: 16, dim: 32, heads: 4, layers: 2 },
    B = 3,
    T = 8;
  const x = Int32Array.from({ length: B * T }, (_, i) => (i * 7) % 50),
    y = Int32Array.from({ length: B * T }, (_, i) => (i * 5 + 1) % 50);
  setBackend(cpu);
  const want = computeGrads(new GPT(cfg, 3), { x, y, B, T });
  useBackend("cuda");
  const got = computeGrads(new GPT({ ...cfg, checkpoint: true, headCheckpoint: true, microBatch: 1 }, 3), { x, y, B, T });
  setBackend(cpu);
  expect(Math.abs(got.loss - want.loss)).toBeLessThan(1e-4);
  want.grads.forEach((v, i) => expect(Math.abs(v - got.grads[i]!)).toBeLessThan(1e-4));
});

test.skipIf(!cudaAvailable())("the sliced loss on the device matches the cpu", () => {
  const cfg = { vocab: 50, ctx: 16, dim: 32, heads: 2, layers: 1 },
    B = 2,
    T = 8;
  const x = Int32Array.from({ length: B * T }, (_, i) => (i * 7) % 50),
    y = Int32Array.from({ length: B * T }, (_, i) => (i * 5 + 1) % 50);
  setBackend(cpu);
  const want = computeGrads(new GPT(cfg, 3), { x, y, B, T });
  useBackend("cuda");
  const got = computeGrads(new GPT({ ...cfg, lossChunk: 5 }, 3), { x, y, B, T });
  setBackend(cpu);
  expect(Math.abs(got.loss - want.loss)).toBeLessThan(1e-4);
  want.grads.forEach((v, i) => expect(Math.abs(v - got.grads[i]!)).toBeLessThan(1e-4));
});

test.skipIf(!cudaAvailable())("the held-out loss on the device matches the cpu, sliced and recomputed settings included", () => {
  const lean = { checkpoint: true, headCheckpoint: true, lossChunk: 5 };
  for (const extra of [{}, lean, { ...lean, rope: true, span: 4 }]) {
    const m = new GPT({ vocab: 50, ctx: 16, dim: 32, heads: 2, layers: 2, ...extra }, 3),
      x = Int32Array.from({ length: 16 }, (_, i) => (i * 7) % 50),
      y = Int32Array.from({ length: 16 }, (_, i) => (i * 5 + 1) % 50),
      batches = [
        { x, y, B: 2, T: 8 },
        { x: y, y: x, B: 1, T: 16 },
      ];
    setBackend(cpu);
    const want = evalLoss(m, batches),
      grads = computeGrads(m, batches[0]!).grads;
    useBackend("cuda");
    expect(Math.abs(evalLoss(m, batches) - want)).toBeLessThan(1e-4);
    // a training step right after still works and agrees
    computeGrads(m, batches[0]!).grads.forEach((v, i) => expect(Math.abs(v - grads[i]!)).toBeLessThan(1e-4));
    setBackend(cpu);
  }
});

test.skipIf(!cudaAvailable())("latent attention with decoupled RoPE on the device matches the cpu, whole and with a local span", () => {
  for (const span of [0, 5]) {
    const m = new GPT({ vocab: 50, ctx: 40, dim: 48, heads: 3, layers: 2, rope: true, span, mla: { kvRank: 8, qRank: 12 } }, 3),
      B = 2,
      T = 24;
    const x = Int32Array.from({ length: B * T }, (_, i) => (i * 7) % 50),
      y = Int32Array.from({ length: B * T }, (_, i) => (i * 5 + 1) % 50);
    setBackend(cpu);
    const want = computeGrads(m, { x, y, B, T });
    useBackend("cuda");
    const got = computeGrads(m, { x, y, B, T });
    setBackend(cpu);
    expect(Math.abs(got.loss - want.loss)).toBeLessThan(1e-4);
    want.grads.forEach((v, i) => expect(Math.abs(v - got.grads[i]!)).toBeLessThan(2e-4));
  }
});
