import { register, has } from "../app/registry.ts";
import { loadBPE } from "../app/text/bpe.ts";

/** Serializable tokenizer description, so workers and restarts can rebuild what the studio registered. */
export interface TokenizerSpec {
  id: string;
  kind: "bpe";
  dir: string;
}

export const ensureTokenizers = async (specs: TokenizerSpec[] = []) => {
  for (const s of specs) if (!has(s.id)) register(await loadBPE(s.id, s.dir));
};
