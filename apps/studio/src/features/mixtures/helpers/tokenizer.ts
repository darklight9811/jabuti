import type { Tokenizer } from "@/features/workspace/domain/schemas";

/** The first tokenizer that reads this kind of data (bytes for text when none is trained). */
export const tokenizerFor = (modality: string, tokenizers: (typeof Tokenizer.infer)[]) => tokenizers.find((t) => t.modality === modality)?.id ?? "text/bytes";
