import { type GPT, getGrads, setGrads } from "../../model/index.ts";
import { bench } from "../../bench/index.ts";
import { add, backend, checkpoint, crossEntropy, scale, softCrossEntropy, type Tensor } from "../../tensor/index.ts";
import type { Batch } from "../domain/batch.ts";
import type { AdamW, NesterovSGD } from "../helpers/optimizer.ts";

/** Learn from a bigger model: loss = alpha * CE(labels) + (1-alpha) * T^2 * CE(student/T, softmax(teacher/T)). */
export interface Distill { teacher: GPT; alpha: number; temp: number }

const softTargets = (teacher: GPT, b: Batch, temp: number) => {
  return softmaxRows(teacher.forward(b.x, b.B, b.T).data, teacher.cfg.vocab, temp);
};
const softmaxRows = (lg: Float32Array, V: number, temp: number) => {
  const out = new Float32Array(lg.length);
  for (let r = 0; r < lg.length; r += V) {
    let m = -Infinity;
    for (let j = 0; j < V; j++) m = Math.max(m, lg[r + j]!);
    let s = 0;
    for (let j = 0; j < V; j++) s += (out[r + j] = Math.exp((lg[r + j]! - m) / temp));
    for (let j = 0; j < V; j++) out[r + j]! /= s;
  }
  return out;
};

/** The loss with only `rows` rows of logits alive at a time: each slice is computed, reduced to a scalar and dropped, then recomputed alone in backward. Same value as the whole-batch loss (distillation included). */
const chunkedLoss = (model: GPT, b: Batch, kd: Distill | undefined, rows: number) => {
  const N = b.B * b.T, h = model.hidden(b.x, b.B, b.T), th = kd ? kd.teacher.hidden(b.x, b.B, b.T) : null;
  let total: Tensor | null = null;
  for (let s = 0; s < N; s += rows) {
    const e = Math.min(N, s + rows), ids = Int32Array.from({ length: e - s }, (_, i) => s + i), w = (e - s) / N;
    const part = checkpoint((hx) => {
      const lg = model.logitsRows(hx, ids), hard = crossEntropy(lg, b.y.subarray(s, e));
      if (!kd) return scale(hard, w);
      const soft = scale(softCrossEntropy(scale(lg, 1 / kd.temp), softmaxRows(kd.teacher.logitsRows(th!, ids).data, kd.teacher.cfg.vocab, kd.temp)), kd.temp ** 2);
      return scale(add(scale(hard, kd.alpha), scale(soft, 1 - kd.alpha)), w);
    }, h);
    total = total ? add(total, part) : part;
  }
  return total!;
};

/** Forward + backward on one batch. Workers call this and ship the flat grads.
 *  With `cfg.microBatch` the batch runs in slices and the slices' gradients are averaged (same result as one pass, much less memory). */
export const computeGrads = (model: GPT, b: Batch, kd?: Distill) => {
  const m = model.cfg.microBatch;
  if (!m || m >= b.B) return gradsOnce(model, b, kd);
  let grads: Float32Array | undefined, loss = 0;
  for (let i = 0; i < b.B; i += m) {
    const n = Math.min(m, b.B - i), w = n / b.B, r = gradsOnce(model, { x: b.x.subarray(i * b.T, (i + n) * b.T), y: b.y.subarray(i * b.T, (i + n) * b.T), B: n, T: b.T }, kd);
    if (!grads) grads = new Float32Array(r.grads.length);
    for (let j = 0; j < grads.length; j++) grads[j]! += r.grads[j]! * w;
    loss += r.loss * w;
  }
  return { loss, grads: grads! };
};

const gradsOnce = (model: GPT, b: Batch, kd?: Distill) => {
  model.params.forEach((p) => p.t.zeroGrad());
  const dev = !kd && !model.cfg.moe ? backend().dev : undefined; // distillation and expert routing stay on the host path
  dev?.begin(model.params.map((p) => p.t));
  let value: number, ce = NaN; // ce: the loss without the MoE balance term, which is what gets reported
  try {
    const loss = bench.span("forward", () => {
      const rows = model.cfg.lossChunk;
      if (rows && b.B * b.T > rows) { // the output head one slice at a time; the MoE balance term is added on top, scaled like the hard loss
        const part = chunkedLoss(model, b, kd, rows), bal = model.aux ? scale(model.aux, (model.cfg.moe!.aux ?? 0.01) * (kd ? kd.alpha : 1)) : null;
        if (bal) ce = part.data[0]!;
        return bal ? add(part, bal) : part;
      }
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
