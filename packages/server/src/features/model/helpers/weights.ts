import type { GPT, Param } from "../domain/gpt.ts";

const sel = (m: GPT, trainableOnly: boolean): Param[] => (trainableOnly ? m.trainable : m.params);

/** Flat views of parameters: the unit of exchange for `distributed`. `trainableOnly` = just the adapters under LoRA. */
export const paramCount = (m: GPT, trainableOnly = false) => sel(m, trainableOnly).reduce((n, p) => n + p.t.size, 0);

export const getWeights = (m: GPT, trainableOnly = false) => {
  const out = new Float32Array(paramCount(m, trainableOnly));
  let o = 0;
  for (const { t } of sel(m, trainableOnly)) {
    out.set(t.data, o);
    o += t.size;
  }
  return out;
};
export const setWeights = (m: GPT, flat: Float32Array, trainableOnly = false) => {
  let o = 0;
  for (const { t } of sel(m, trainableOnly)) {
    t.data.set(flat.subarray(o, o + t.size));
    o += t.size;
  }
};
/** Gradients exist only for trainable params. */
export const getGrads = (m: GPT) => {
  const out = new Float32Array(paramCount(m, true));
  let o = 0;
  for (const { t } of m.trainable) {
    if (t.grad) out.set(t.grad, o);
    o += t.size;
  }
  return out;
};
export const setGrads = (m: GPT, flat: Float32Array) => {
  let o = 0;
  for (const { t } of m.trainable) {
    t.grad = flat.slice(o, o + t.size);
    o += t.size;
  }
};

/** Copy every base parameter of `from` into `to` by name (adapters in `to` are untouched). */
export const copyBase = (to: GPT, from: GPT) => {
  const src = new Map(from.params.map((p) => [p.name, p.t]));
  for (const { name, t, adapter } of to.params) if (!adapter) t.data.set(src.get(name)!.data);
};
