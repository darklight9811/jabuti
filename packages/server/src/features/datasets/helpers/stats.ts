import { get } from "../../tokenizers/index.ts";
import { tokenizeSource } from "../app/batcher.ts";
import { openSource } from "../io/sources.ts";
import type { SourceConfig } from "../domain/source.ts";

/** What the studio shows for a source under a given tokenizer. */
export const describeSource = async (c: SourceConfig, tokenizerId: string) => {
  const tok = get(tokenizerId),
    ids = await tokenizeSource(c, tok);
  let samples = 0,
    preview = "";
  for await (const s of openSource(c).samples()) {
    if (!samples++ && typeof s.raw === "string") preview = s.raw.slice(0, 300);
  }
  const counts = new Map<number, number>();
  for (const t of ids) counts.set(t, (counts.get(t) ?? 0) + 1);
  const top = [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 32)
    .map(([id, n]) => ({ id, n }));
  return { samples, tokens: ids.length, distinct: counts.size, vocab: tok.vocabSize, top, preview };
};
