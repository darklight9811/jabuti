import { expect, test } from "bun:test";
import { GPT, getGrads } from "../model/index.ts";
import { cudaAvailable } from "../tensor/app/cuda.ts";
import { setBackend, cpu, useBackend } from "../tensor/index.ts";
import { computeGrads } from "./index.ts";

test.skipIf(!cudaAvailable())("device activation checkpointing gives the same loss and gradients as storing the activations", () => {
  const B = 4,
    T = 16,
    V = 40,
    x = Int32Array.from({ length: B * T }, (_, i) => (i * 7) % V),
    y = Int32Array.from({ length: B * T }, (_, i) => (i * 7 + 1) % V);
  useBackend("cuda");
  const run = (checkpoint: boolean) => {
    const m = new GPT({ vocab: V, ctx: T, dim: 32, heads: 2, layers: 3, checkpoint }, 3);
    const loss = (computeGrads(m, { x, y, B, T } as never) as { loss: number }).loss;
    return { loss, g: Float32Array.from(getGrads(m)) };
  };
  const a = run(false),
    b = run(true);
  setBackend(cpu);
  expect(Math.abs(a.loss - b.loss)).toBeLessThan(1e-5);
  expect(a.g.some((v) => v !== 0)).toBe(true);
  a.g.forEach((v, i) => expect(Math.abs(v - b.g[i]!)).toBeLessThan(1e-5));
});
