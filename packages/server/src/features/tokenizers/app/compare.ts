import type { Tokenizer } from "../domain/tokenizer.ts";

/** Efficiency of tokenizers on one text: fewer tokens per word = cheaper training and longer effective context. */
export const compare = (text: string, tokenizers: Tokenizer<any>[]) => {
  const words = Math.max(1, text.trim().split(/\s+/).length);
  return tokenizers.map((t) => {
    const tokens = t.encode(text).length;
    return { id: t.id, tokens, charsPerToken: text.length / Math.max(1, tokens), tokensPerWord: tokens / words };
  });
};
