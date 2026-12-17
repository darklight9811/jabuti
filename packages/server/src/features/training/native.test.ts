import { expect, test } from "bun:test";
import { GPT } from "../model/index.ts";
import { cpu, setBackend, useBackend } from "../tensor/index.ts";
import { nativeAvailable } from "../tensor/app/native.ts";
import { AdamW, applyGrads, computeGrads } from "./index.ts";

const batch = (V: number, B: number, T: number) => ({ x: Int32Array.from({ length: B * T }, (_, i) => (i * 7) % V), y: Int32Array.from({ length: B * T }, (_, i) => (i * 5 + 1) % V), B, T });

test.skipIf(!nativeAvailable())("native kernels give the cpu's loss and grads, with and without LoRA", () => {
  for (const lora of [undefined, { rank: 4, alpha: 8, targets: ["q", "w1"] as ("q" | "w1")[] }]) {
    const m = new GPT({ vocab: 97, ctx: 40, dim: 72, heads: 2, layers: 2, lora }, 3), b = batch(97, 3, 37);
    setBackend(cpu);
    const want = computeGrads(m, b);
    useBackend("native");
    const got = computeGrads(m, b);
    setBackend(cpu);
    expect(Math.abs(got.loss - want.loss)).toBeLessThan(1e-4);
    want.grads.forEach((v, i) => expect(Math.abs(v - got.grads[i]!)).toBeLessThan(2e-4));
  }
});

test.skipIf(!nativeAvailable())("AdamW with native kernels follows the cpu over several steps", () => {
  const b = batch(50, 2, 8);
  const run = (id: "cpu" | "native") => {
    const m = new GPT({ vocab: 50, ctx: 16, dim: 32, heads: 2, layers: 1 }, 4), opt = new AdamW({ lr: 1e-2, clip: 0.5 });
    useBackend(id);
    for (let s = 0; s < 5; s++) applyGrads(m, opt, computeGrads(m, b).grads, 1e-2);
    setBackend(cpu);
    return m.params.map((p) => p.t.data);
  };
  const want = run("cpu"), got = run("native");
  want.forEach((w, k) => w.forEach((v, i) => expect(Math.abs(v - got[k]![i]!)).toBeLessThan(1e-4)));
});
