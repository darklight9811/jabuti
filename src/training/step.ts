import { type GPT, getGrads, setGrads } from "../model/index.ts";
import { bench } from "../bench/index.ts";
import { crossEntropy } from "../tensor/index.ts";
import type { Batch } from "./batch.ts";
import type { AdamW, NesterovSGD } from "./optimizer.ts";

/** Forward + backward on one batch. Workers call this and ship the flat grads. */
export const computeGrads = (model: GPT, b: Batch) => {
  model.params.forEach((p) => p.t.zeroGrad());
  const loss = bench.span("forward", () => crossEntropy(model.forward(b.x, b.B, b.T), b.y));
  bench.span("backward", () => loss.backward());
  bench.count("tokens", b.B * b.T);
  return { loss: loss.data[0]!, grads: getGrads(model) };
};

/** Apply (possibly averaged) flat grads with the optimizer. The coordinator calls this. */
export const applyGrads = (model: GPT, opt: AdamW, grads: Float32Array, lr?: number) => {
  setGrads(model, grads);
  return bench.span("optimizer", () => opt.step(model.params.map((p) => p.t), lr));
};

/** Apply an averaged weight delta (pseudo-gradient = start - end) with the outer optimizer. */
export const applyOuter = (model: GPT, outer: NesterovSGD, delta: Float32Array) => {
  setGrads(model, delta);
  outer.step(model.trainable.map((p) => p.t));
};
