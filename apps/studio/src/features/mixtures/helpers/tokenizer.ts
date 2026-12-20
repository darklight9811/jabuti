import type { Tokenizer } from "@/features/workspace/domain/schemas";

/** What a source joining a mixture is read with: the tokenizer its neighbours of this kind already use (one mixture shares one id space), else a trained one over raw bytes. */
export const tokenizerFor = (modality: string, tokenizers: (typeof Tokenizer.infer)[], entries: { tokenizer: string }[] = []) => {
  const fit = tokenizers.filter((t) => t.modality === modality);
  return (fit.find((t) => entries.some((e) => e.tokenizer === t.id)) ?? fit.find((t) => t.id !== "text/bytes") ?? fit[0])?.id ?? "text/bytes";
};
