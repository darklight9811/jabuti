import type { GPT } from "./gpt.ts";

/** Flat views of all parameters: this is what travels between workers and the coordinator. */
export const paramCount = (m: GPT) => m.params.reduce((n, p) => n + p.t.size, 0);

export const getWeights = (m: GPT) => {
  const out = new Float32Array(paramCount(m));
  let o = 0;
  for (const { t } of m.params) { out.set(t.data, o); o += t.size; }
  return out;
};
export const setWeights = (m: GPT, flat: Float32Array) => {
  let o = 0;
  for (const { t } of m.params) { t.data.set(flat.subarray(o, o + t.size)); o += t.size; }
};
export const getGrads = (m: GPT) => {
  const out = new Float32Array(paramCount(m));
  let o = 0;
  for (const { t } of m.params) { if (t.grad) out.set(t.grad, o); o += t.size; }
  return out;
};
export const setGrads = (m: GPT, flat: Float32Array) => {
  let o = 0;
  for (const { t } of m.params) { t.grad = flat.slice(o, o + t.size); o += t.size; }
};
