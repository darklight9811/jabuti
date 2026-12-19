import { type } from "arktype";

export const Model = type({
  name: "string",
  kind: "'run' | 'base' | 'adapter'",
  bytes: "number",
  at: "number",
  step: "number",
  tokenizer: "string | null",
  quantized: "boolean",
  params: "number | null",
  cfg: type({ vocab: "number", ctx: "number", dim: "number", heads: "number", layers: "number" }).or("null"),
  rank: "number | null",
  base: "string | null",
  origin: "string | null",
  usedBy: "string[]",
});
export const Models = Model.array();
export type Model = typeof Model.infer;
export const Imported = type({ cfg: { ctx: "number" }, params: "number", tokenizer: "string | null", arch: "string" });
export const Quant = type({ from: "number", to: "number" });
export const KINDS = { run: "trained run", base: "base model", adapter: "adapter" } as const;
