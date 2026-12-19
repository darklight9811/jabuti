import { type } from "arktype";

export const Tokenizers = type({ id: "string", modality: "string", vocabSize: "number", custom: "boolean", imported: "boolean", usedBy: "string[]" }).array();
export type Tok = (typeof Tokenizers.infer)[number];
export const Tokenized = type({ ids: "number[]", pieces: "string[]", count: "number" });
export const Compared = type({ id: "string", tokens: "number", tokensPerWord: "number", charsPerToken: "number" }).array();
export const Trained = type({ id: "string", vocab: "number", chars: "number" });
export const Efficiency = type({ id: "string", tokensPerChar: { "[string]": "number" } }).array();
export const Removed = type({ ok: "boolean" });
