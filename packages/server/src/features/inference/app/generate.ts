import type { GPT } from "../../model/index.ts";
import { rng } from "../../tensor/index.ts";

export interface SampleOpts { n: number; temperature?: number; topK?: number; seed?: number }

/** Autoregressive sampling over token ids (modality-agnostic). temperature 0 = greedy. */
export const generate = (model: GPT, prompt: Int32Array, { n, temperature = 1, topK = 0, seed = 1 }: SampleOpts) => {
  const r = rng(seed), V = model.cfg.vocab, ids = [...prompt];
  for (let i = 0; i < n; i++) {
    const ctx = Int32Array.from(ids.slice(-model.cfg.ctx)), T = ctx.length;
    const row = model.forward(ctx, 1, T).data.subarray((T - 1) * V, T * V);
    ids.push(pick(row, temperature, topK, r));
  }
  return Int32Array.from(ids.slice(prompt.length));
};

const pick = (logits: Float32Array, temp: number, topK: number, r: () => number) => {
  if (temp <= 0) return logits.indexOf(Math.max(...logits));
  const idx = [...logits.keys()].sort((a, b) => logits[b]! - logits[a]!).slice(0, topK > 0 ? topK : undefined);
  const mx = logits[idx[0]!]!, p = idx.map((i) => Math.exp((logits[i]! - mx) / temp));
  let u = r() * p.reduce((a, b) => a + b, 0);
  for (let j = 0; j < idx.length; j++) if ((u -= p[j]!) <= 0) return idx[j]!;
  return idx[idx.length - 1]!;
};
