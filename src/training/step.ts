import { type GPT, getGrads, setGrads } from "../model/index.ts";
import { crossEntropy } from "../tensor/index.ts";
import type { Batch } from "./batch.ts";
import type { AdamW } from "./optimizer.ts";

/** Forward + backward on one batch. Workers call this and ship the flat grads. */
export const computeGrads = (model: GPT, b: Batch) => {
  model.params.forEach((p) => p.t.zeroGrad());
  const loss = crossEntropy(model.forward(b.x, b.B, b.T), b.y);
  loss.backward();
  return { loss: loss.data[0]!, grads: getGrads(model) };
};

/** Apply (possibly averaged) flat grads with the optimizer. The coordinator calls this. */
export const applyGrads = (model: GPT, opt: AdamW, grads: Float32Array, lr?: number) => {
  setGrads(model, grads);
  return opt.step(model.params.map((p) => p.t), lr);
};
