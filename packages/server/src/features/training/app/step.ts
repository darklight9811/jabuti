import { type GPT, getGrads, setGrads } from "../../model/index.ts";
import { bench } from "../../bench/index.ts";
import { add, backend, crossEntropy, scale, softCrossEntropy } from "../../tensor/index.ts";
import type { Batch } from "../domain/batch.ts";
import type { AdamW, NesterovSGD } from "../helpers/optimizer.ts";

/** Learn from a bigger model: loss = alpha * CE(labels) + (1-alpha) * T^2 * CE(student/T, softmax(teacher/T)). */
export interface Distill { teacher: GPT; alpha: number; temp: number }

const softTargets = (teacher: GPT, b: Batch, temp: number) => {
  const lg = teacher.forward(b.x, b.B, b.T).data, V = teacher.cfg.vocab, out = new Float32Array(lg.length);
  for (let r = 0; r < lg.length; r += V) {
    let m = -Infinity;
    for (let j = 0; j < V; j++) m = Math.max(m, lg[r + j]!);
    let s = 0;
    for (let j = 0; j < V; j++) s += (out[r + j] = Math.exp((lg[r + j]! - m) / temp));
    for (let j = 0; j < V; j++) out[r + j]! /= s;
  }
  return out;
};

/** Forward + backward on one batch. Workers call this and ship the flat grads. */
export const computeGrads = (model: GPT, b: Batch, kd?: Distill) => {
  model.params.forEach((p) => p.t.zeroGrad());
  const dev = !kd && !model.cfg.checkpoint && !model.cfg.moe ? backend().dev : undefined; // distillation, checkpointing and expert routing stay on the host path
  dev?.begin(model.params.map((p) => p.t));
  let value: number, ce = NaN; // ce: the loss without the MoE balance term, which is what gets reported
  try {
    const loss = bench.span("forward", () => {
      const logits = model.forward(b.x, b.B, b.T), hard = crossEntropy(logits, b.y);
      if (model.aux) ce = hard.data[0]!;
      const total = model.aux ? add(hard, scale(model.aux, model.cfg.moe!.aux ?? 0.01)) : hard; // MoE: keep the experts evenly used
      if (!kd) return total;
      const soft = scale(softCrossEntropy(scale(logits, 1 / kd.temp), softTargets(kd.teacher, b, kd.temp)), kd.temp ** 2);
      return add(scale(total, kd.alpha), scale(soft, 1 - kd.alpha));
    });
    bench.span("backward", () => loss.backward());
    bench.count("tokens", b.B * b.T);
    value = model.aux ? ce : loss.data[0]!;
  } finally { dev?.end(); } // copies the grads back
  return { loss: value, grads: getGrads(model) };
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
