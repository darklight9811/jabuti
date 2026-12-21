import { bench } from "../../bench/index.ts";
import type { Batch } from "../../training/index.ts";
import { get, type Tokenizer } from "../../tokenizers/index.ts";
import { rng } from "../../tensor/index.ts";
import { langOf } from "../../bilingual/index.ts";
import { openSource } from "../io/sources.ts";
import { cachedTokens, encodeDocument, inMemory, streamTokens, type Tokens } from "../io/token-cache.ts";
import type { FlatMixture, SourceConfig } from "../domain/source.ts";

/** `training` closes each document with the end marker; counting and inspecting a source leave it out. */
export const tokenizeSource = async (c: SourceConfig, tok: Tokenizer<any>, training = false) => {
  const src = openSource(c);
  if (src.modality !== tok.modality) throw new Error(`source ${c.id} is ${src.modality}, tokenizer ${tok.id} is ${tok.modality}`);
  const parts: Int32Array[] = [];
  for await (const s of src.samples()) parts.push(bench.span("tokenize", () => (training ? encodeDocument(tok, s.raw) : tok.encode(s.raw))));
  const out = new Int32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

/** A source's tokens: through the on-disk cache when JABUTI_TOKENS names a directory (the server sets it), otherwise encoded into memory. */
const tokensOf = async (c: SourceConfig, tok: Tokenizer<any>, seed: number): Promise<Tokens> => {
  if (c.kind === "huggingface") {
    // never cached: not filling the disk is the point
    if (tok.modality !== "text") throw new Error(`source ${c.id} is text, tokenizer ${tok.id} is ${tok.modality}`);
    return streamTokens(c, tok, seed);
  }
  const dir = process.env.JABUTI_TOKENS;
  if (c.kind === "git") return inMemory(await tokenizeSource(c, tok, true)); // cloned anew each run: a cache would serve the old commit
  if (!dir) return inMemory(await tokenizeSource(c, tok, true));
  if (openSource(c).modality !== tok.modality) throw new Error(`source ${c.id} is ${c.modality}, tokenizer ${tok.id} is ${tok.modality}`);
  return cachedTokens(c, tok, dir);
};

export interface BatcherOpts {
  ctx: number;
  B: number;
  seed: number;
  /** keep the last 5% of every large enough source out of training, as `validation` */
  holdout?: boolean;
}

/** validation windows, shared out between the sources by weight */
const VAL_WINDOWS = 8;

/** Weighted sampling over a mixture; random windows of ctx+1 tokens. Different seeds = different shards (one per worker). */
export const makeBatcher = async (sources: SourceConfig[], mix: FlatMixture, { ctx, B, seed, holdout }: BatcherOpts) => {
  const entries = await Promise.all(
    mix.entries.map(async (e) => {
      const cfg = sources.find((s) => s.id === e.source);
      if (!cfg) throw new Error(`mixture ${mix.id}: unknown source ${e.source}`);
      const tok = get(e.tokenizer),
        tokens = await tokensOf(cfg, tok, seed);
      if ((e.weight > 0 || (e.weightEnd ?? 0) > 0) && tokens.length < ctx + 1) throw new Error(`source ${e.source} has ${tokens.length} tokens, need > ctx (${ctx})`);
      let lang = e.lang ?? (cfg.kind === "parallel" ? "parallel" : undefined);
      if (!lang && mix.targets) {
        // no tag: classify a sample of the source's own text
        let sample = "";
        for await (const s of openSource(cfg).samples()) {
          if (typeof s.raw === "string") sample += s.raw.slice(0, 4000);
          if (sample.length > 4000) break;
        }
        lang = langOf(sample);
      }
      return { tokens, weight: e.weight, end: e.weightEnd ?? e.weight, vocab: tok.vocabSize, lang: lang ?? "other" };
    }),
  );
  if (!(entries.reduce((n, e) => n + e.weight, 0) > 0 || entries.reduce((n, e) => n + e.end, 0) > 0)) throw new Error(`mixture ${mix.id} has no weight`);
  const r = rng(seed);
  // a source under 20 windows long is too small to give any away
  const held = (length: number) => (holdout && length >= 20 * (ctx + 1) ? Math.floor(length * 0.05) : 0);
  /** fixed windows from the held-out tails: the same for every worker and after a resume, whatever the seed. Empty when no source can spare any. */
  const weights = entries.reduce((n, e) => n + (held(e.tokens.length) ? e.weight : 0), 0);
  const validation: Batch[] = entries.flatMap((e) => {
    const h = held(e.tokens.length);
    if (!h || !(e.weight > 0)) return [];
    const n = Math.max(1, Math.round((VAL_WINDOWS * e.weight) / weights));
    return Array.from({ length: n }, (_, i) => {
      const w = e.tokens.read(e.tokens.length - h + Math.floor((i * Math.max(0, h - ctx - 1)) / Math.max(1, n - 1)), ctx + 1).slice();
      return { x: w.subarray(0, ctx), y: w.subarray(1, ctx + 1), B: 1, T: ctx };
    });
  });
  // ponytail: modalities share one id space; vocab = max over tokenizers. Offset per tokenizer if ids must not collide.
  const vocab = Math.max(...entries.map((e) => e.vocab));
  /** progress 0..1 through training moves every entry's weight toward its weightEnd (curriculum); omitted = start weights */
  const counts: Record<string, number> = {}; // sequences drawn per language (equal length, so also the token share)
  const next = (progress = 0): Batch =>
    bench.span("data.batch", () => {
      const ws = entries.map((e) => e.weight + (e.end - e.weight) * progress),
        total = ws.reduce((a, b) => a + b, 0) || 1;
      const langs = mix.targets ? Object.keys(mix.targets).filter((l) => (mix.targets![l] ?? 0) > 0 && entries.some((e, i) => e.lang === l && ws[i]! > 0)) : [],
        ltotal = langs.reduce((a, l) => a + mix.targets![l]!, 0);
      const x = new Int32Array(B * ctx),
        y = new Int32Array(B * ctx);
      for (let b = 0; b < B; b++) {
        let e: (typeof entries)[number];
        if (langs.length) {
          // language first (by target share), then a source of that language by weight
          let lu = r() * ltotal,
            lang = langs.find((l) => (lu -= mix.targets![l]!) <= 0) ?? langs[0]!;
          const inLang = entries.map((x, i) => (x.lang === lang ? ws[i]! : 0)),
            lt = inLang.reduce((a, c) => a + c, 0);
          let u = r() * lt;
          e = entries.find((_, i) => inLang[i]! > 0 && (u -= inLang[i]!) <= 0) ?? entries.find((_, i) => inLang[i]! > 0)!;
        } else {
          let u = r() * total;
          e = entries.find((_, i) => ws[i]! > 0 && (u -= ws[i]!) <= 0) ?? entries.find((_, i) => ws[i]! > 0)!;
        }
        counts[e.lang] = (counts[e.lang] ?? 0) + 1;
        const s = Math.floor(r() * (e.tokens.length - held(e.tokens.length) - ctx));
        const w = e.tokens.read(s, ctx + 1);
        x.set(w.subarray(0, ctx), b * ctx);
        y.set(w.subarray(1, ctx + 1), b * ctx);
      }
      return { x, y, B, T: ctx };
    });
  /** realized share of sequences per language so far */
  const realized = () => {
    const n = Object.values(counts).reduce((a, b) => a + b, 0) || 1;
    return Object.fromEntries(Object.entries(counts).map(([l, c]) => [l, c / n]));
  };
  return { next, validation, vocab, tokens: entries.map((e) => e.tokens.length), realized };
};
