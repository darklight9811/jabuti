import { mixtures } from "@/features/workspace/io/collections";
import type { Mixture, Source, Tokenizer } from "@/features/workspace/domain/schemas";
import { tokenizerFor } from "../helpers/tokenizer";

/** A new mixture of the picked sources, equal weights, each read by the first tokenizer that fits it. */
export const createMixture = (id: string, picked: string[], sources: Source[], tokenizers: (typeof Tokenizer.infer)[], inside: string[] = []) =>
  mixtures.insert({
    id,
    entries: [
      ...picked.map((source) => ({ source, weight: 1, tokenizer: tokenizerFor(sources.find((s) => s.id === source)?.modality ?? "text", tokenizers) })),
      ...inside.map((mixture) => ({ mixture, weight: 1 })),
    ],
  } as never);
export const editMixture = (id: string, fn: (d: Mixture) => void) => mixtures.update(id, fn as never);
export const deleteMixture = (id: string) => mixtures.delete(id);
