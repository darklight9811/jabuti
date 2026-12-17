import type { Tokenizer } from "../../domain/tokenizer.ts";

/** Baseline: UTF-8 bytes, vocab 256. Replaced/joined by BPE in a later PR. */
export const bytes: Tokenizer<string> = {
  id: "text/bytes",
  modality: "text",
  vocabSize: 256,
  encode: (s) => Int32Array.from(new TextEncoder().encode(s)),
  decode: (ids) => new TextDecoder().decode(Uint8Array.from(ids)),
};
