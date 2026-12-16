import { bench } from "../bench/index.ts";
import type { Batch } from "../training/index.ts";
import { get, type Tokenizer } from "../tokenizers/index.ts";
import { rng } from "../tensor/index.ts";
import { openSource } from "./sources.ts";
import type { Mixture, SourceConfig } from "./source.ts";

export const tokenizeSource = async (c: SourceConfig, tok: Tokenizer<any>) => {
  const src = openSource(c);
  if (src.modality !== tok.modality) throw new Error(`source ${c.id} is ${src.modality}, tokenizer ${tok.id} is ${tok.modality}`);
  const parts: Int32Array[] = [];
  for await (const s of src.samples()) parts.push(bench.span("tokenize", () => tok.encode(s.raw)));
  const out = new Int32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

export interface BatcherOpts { ctx: number; B: number; seed: number }

/** Weighted sampling over a mixture; random windows of ctx+1 tokens. Different seeds = different shards (one per worker). */
export const makeBatcher = async (sources: SourceConfig[], mix: Mixture, { ctx, B, seed }: BatcherOpts) => {
  const entries = await Promise.all(mix.entries.map(async (e) => {
    const cfg = sources.find((s) => s.id === e.source);
    if (!cfg) throw new Error(`mixture ${mix.id}: unknown source ${e.source}`);
    const tok = get(e.tokenizer), tokens = await tokenizeSource(cfg, tok);
    if ((e.weight > 0 || (e.weightEnd ?? 0) > 0) && tokens.length < ctx + 1) throw new Error(`source ${e.source} has ${tokens.length} tokens, need > ctx (${ctx})`);
    return { tokens, weight: e.weight, end: e.weightEnd ?? e.weight, vocab: tok.vocabSize };
  }));
  if (!(entries.reduce((n, e) => n + e.weight, 0) > 0 || entries.reduce((n, e) => n + e.end, 0) > 0)) throw new Error(`mixture ${mix.id} has no weight`);
  const r = rng(seed);
  // ponytail: modalities share one id space; vocab = max over tokenizers. Offset per tokenizer if ids must not collide.
  const vocab = Math.max(...entries.map((e) => e.vocab));
  /** progress 0..1 through training moves every entry's weight toward its weightEnd (curriculum); omitted = start weights */
  const next = (progress = 0): Batch => bench.span("data.batch", () => {
    const ws = entries.map((e) => e.weight + (e.end - e.weight) * progress), total = ws.reduce((a, b) => a + b, 0) || 1;
    const x = new Int32Array(B * ctx), y = new Int32Array(B * ctx);
    for (let b = 0; b < B; b++) {
      let u = r() * total, e = entries.find((_, i) => ws[i]! > 0 && (u -= ws[i]!) <= 0) ?? entries.find((_, i) => ws[i]! > 0)!;
      const s = Math.floor(r() * (e.tokens.length - ctx));
      x.set(e.tokens.subarray(s, s + ctx), b * ctx);
      y.set(e.tokens.subarray(s + 1, s + ctx + 1), b * ctx);
    }
    return { x, y, B, T: ctx };
  });
  return { next, vocab, tokens: entries.map((e) => e.tokens.length) };
};
