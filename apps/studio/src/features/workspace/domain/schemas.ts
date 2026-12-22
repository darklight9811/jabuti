import { type } from "arktype";

// What the model server sends, checked at the boundary. Unlisted keys pass through untouched.
export const Source = type({
  id: "string",
  kind: "string",
  modality: "string",
  "path?": "string",
  "url?": "string",
  "text?": "string",
  "license?": "string",
  "origin?": "string",
  "dataset?": "string",
  "code?": "string",
  "count?": "number",
  "config?": "string",
  "split?": "string",
  "column?": "string",
  "dedup?": "boolean",
  "nearDedup?": "number",
});
export const Entry = type({ source: "string", weight: "number", "weightEnd?": "number", tokenizer: "string", "lang?": "string" });
/** Another mixture used whole as one part of this one. */
export const MixtureRef = type({ mixture: "string", weight: "number", "weightEnd?": "number" });
export const Mixture = type({ id: "string", entries: type(Entry, "|", MixtureRef).array(), "targets?": "Record<string, number>" });
export const Workspace = type({ sources: Source.array(), mixtures: Mixture.array() });
export const Tokenizer = type({ id: "string", modality: "string", vocabSize: "number" });
/** Everything the studio needs to know at once: the workspace plus the models and tokenizers on the server. */
export const State = type({
  workspace: Workspace,
  bases: "string[]",
  runs: "string[]",
  adapters: type({ name: "string", bytes: "number" }).array(),
  "training?": "boolean",
  tokenizers: Tokenizer.array(),
  presets: "Record<string, Record<string, number>>",
});
export type Workspace = typeof Workspace.infer;
export type Source = typeof Source.infer;
export type Mixture = typeof Mixture.infer;
export type MixtureRef = typeof MixtureRef.infer;
