import { type } from "arktype";

/** One dataset source as listed: folders know their entries and size. */
export const DatasetRow = type({
  id: "string",
  kind: "string",
  modality: "string",
  license: "string | null",
  origin: "string | null",
  dedup: "boolean",
  entries: "number | null",
  bytes: "number | null",
  "score?": "number | null",
});
export const DatasetRows = DatasetRow.array();
export const EntryRows = type({ items: type({ name: "string", bytes: "number", preview: "string" }).array(), total: "number", bytes: "number" });
export const EntryText = type({ text: "string" });
export const EntryCreated = type({ name: "string" });
/** What starting an import answers with: the id of its job (see HfJobList). */
export const Started = type({ id: "string" });
export type Started = typeof Started.infer;

export const Describe = type({ samples: "number", tokens: "number", distinct: "number", vocab: "number", preview: "string", top: type({ id: "number", n: "number" }).array() });
export const Quality = type({
  score: "number",
  samples: "number",
  chars: "number",
  median: "number",
  truncated: "boolean",
  languages: "Record<string, number>",
  checks: type({ id: "string", label: "string", hint: "string", value: "number", limit: "number", bad: "boolean", "example?": "string" }).array(),
});
export const SavedQuality = type({ report: Quality.or("null") });
export const Parallel = type({ total: "number", kept: "number", reasons: "Record<string, number>", dropped: type({ id: "string", reason: "string" }).array() });

export const HfList = type({ id: "string", license: "string", downloads: "number", likes: "number", gated: "boolean", languages: "string[]", url: "string", "runs?": "number" }).array();
export type HfHit = (typeof HfList.infer)[number];
export const HfCard = type({ id: "string", license: "string", downloads: "number", likes: "number", gated: "boolean", languages: "string[]", url: "string", readme: "string" });
export const HfSample = type({ rows: "string[]" });
export const HfInfo = type({ partial: "boolean", splits: type({ config: "string", split: "string", bytes: "number", files: "unknown[]" }).array() });
export type HfSplit = (typeof HfInfo.infer)["splits"][number];
export const HfStarted = type({ id: "string", bytes: "number", files: "number" });
export const HfJobList = type({
  id: "string",
  kind: "'huggingface' | 'scrape' | 'text' | 'git' | 'openrouter' | 'model'",
  name: "string",
  dataset: "string",
  state: "'queued' | 'running' | 'done' | 'failed' | 'cancelled'",
  rows: "number",
  shards: "number",
  bytes: "number",
  filesDone: "number",
  filesTotal: "number",
  column: "string",
  "error?": "string",
  "note?": "string",
}).array();

export const MODALITIES = [
  ["text", "text"],
  ["image", "images"],
  ["audio", "audio"],
  ["video", "video"],
] as const;
