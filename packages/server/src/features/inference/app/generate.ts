import type { GPT } from "../../model/index.ts";
import { rng } from "../../tensor/index.ts";

export interface SampleOpts {
  n: number;
  temperature?: number;
  topK?: number;
  seed?: number;
}

/** Tokens of an over-long text that are kept when `n` more are wanted: its end, leaving room for the reply. */
/** A conversation that outgrew the window loses whole old turns (a piece marked `turn` starts one), never half of the newest one. */
export const fitTurns = (pieces: Int32Array[], turns: boolean[], max: number) => {
  let total = pieces.reduce((n, p) => n + p.length, 0),
    from = 0,
    dropped = 0;
  for (let next = turns.indexOf(true, 1); total > max && next > 0; next = turns.indexOf(true, next + 1), dropped++) for (; from < next; from++) total -= pieces[from]!.length;
  return { pieces: pieces.slice(from), dropped };
};
export const room = (ctx: number, n: number) => ctx - Math.min(n, ctx >> 1);

/** Autoregressive sampling over token ids (modality-agnostic), one token at a time. temperature 0 = greedy.
 *  Each token costs one step over the cached keys and values. Positions are learned, so a full window cannot slide: its end is read again from the start. */
export function* sample(model: GPT, prompt: Int32Array, { n, temperature = 1, topK = 0, seed = 1 }: SampleOpts) {
  const r = rng(seed),
    { ctx } = model.cfg,
    ids = [...prompt];
  let cache = model.newCache();
  for (let i = 0; i < n; i++) {
    let logits: Float32Array;
    if (i && cache.len < ctx) logits = model.step(Int32Array.of(ids[ids.length - 1]!), cache);
    else {
      const left = n - i,
        keep = ids.length + left - 1 <= ctx ? ids.length : room(ctx, left);
      cache = model.newCache();
      logits = model.step(Int32Array.from(ids.slice(-keep)), cache);
    }
    const id = pick(logits, temperature, topK, r);
    ids.push(id);
    yield id;
  }
}

export const generate = (model: GPT, prompt: Int32Array, o: SampleOpts) => Int32Array.from(sample(model, prompt, o));

/** Ids of the `k` largest logits, largest first, ties by id (all of them when k is 0). Keeps a short list instead of sorting the vocabulary. */
export const best = (logits: Float32Array, k: number): number[] => {
  if (!(k > 0 && k < logits.length)) return [...logits.keys()].sort((a, b) => logits[b]! - logits[a]!);
  const top: number[] = [];
  for (let i = 0; i < logits.length; i++) {
    const v = logits[i]!;
    if (top.length === k && v <= logits[top[k - 1]!]!) continue;
    let j = top.length;
    while (j && logits[top[j - 1]!]! < v) j--;
    top.splice(j, 0, i);
    if (top.length > k) top.pop();
  }
  return top;
};

export const pick = (logits: Float32Array, temp: number, topK: number, r: () => number) => {
  if (temp <= 0) return logits.indexOf(Math.max(...logits));
  const idx = best(logits, topK);
  const mx = logits[idx[0]!]!,
    p = idx.map((i) => Math.exp((logits[i]! - mx) / temp));
  let u = r() * p.reduce((a, b) => a + b, 0);
  for (let j = 0; j < idx.length; j++) if ((u -= p[j]!) <= 0) return idx[j]!;
  return idx[idx.length - 1]!;
};

/** `generate` for latent-attention models (`cfg.mla`) with a latent cache: each new token costs one step over the cached latents instead of a forward over the whole window. Same tokens as `generate` for the same seed; models without MLA, or runs longer than `ctx`, fall back to it. */
export const generateCached = (model: GPT, prompt: Int32Array, o: SampleOpts) => {
  const mla = model.cfg.mla,
    { ctx, layers } = model.cfg;
  if (!mla || model.cfg.rope || model.cfg.span || prompt.length + o.n > ctx || !prompt.length) return generate(model, prompt, o);
  const { temperature = 1, topK = 0, seed = 1 } = o,
    r = rng(seed),
    cache = Array.from({ length: layers }, () => new Float32Array(ctx * mla.kvRank)),
    out: number[] = [];
  let logits: Float32Array = new Float32Array(0);
  prompt.forEach((id, pos) => (logits = model.stepMLA(id, pos, cache)));
  for (let i = 0; i < o.n; i++) {
    const id = pick(logits, temperature, topK, r);
    out.push(id);
    if (i < o.n - 1) logits = model.stepMLA(id, prompt.length + i, cache);
  }
  return Int32Array.from(out);
};
