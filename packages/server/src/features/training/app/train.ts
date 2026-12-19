import { bench } from "../../bench/index.ts";
import type { GPT } from "../../model/index.ts";
import type { Batch } from "../domain/batch.ts";
import { AdamW, lrAt } from "../helpers/optimizer.ts";
import { applyGrads, computeGrads } from "./step.ts";

export interface TrainOpts {
  model: GPT;
  next: () => Batch;
  steps: number;
  lr: number;
  onStep?: (step: number, loss: number) => void;
}

/** Single-process training. Distributed training reuses computeGrads/applyGrads. */
export const train = ({ model, next, steps, lr, onStep }: TrainOpts) => {
  const opt = new AdamW({ lr });
  let loss = NaN;
  for (let s = 0; s < steps; s++) {
    const r = bench.span("step", () => {
      const r = computeGrads(model, next());
      applyGrads(model, opt, r.grads, lrAt(s, steps, lr));
      return r;
    });
    loss = r.loss;
    onStep?.(s, loss);
  }
  return loss;
};
