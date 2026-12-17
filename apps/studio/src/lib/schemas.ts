import { type } from "arktype";

// What the model server sends, checked at the boundary. Unlisted keys pass through untouched.
export const Source = type({ id: "string", kind: "string", modality: "string", "path?": "string", "text?": "string", "license?": "string", "dedup?": "boolean" });
export const Entry = type({ source: "string", weight: "number", "weightEnd?": "number", tokenizer: "string", "lang?": "string" });
export const Mixture = type({ id: "string", entries: Entry.array(), "targets?": "Record<string, number>" });
export const Workspace = type({ sources: Source.array(), mixtures: Mixture.array() });
export const Tokenizer = type({ id: "string", modality: "string", vocabSize: "number" });
export const State = type({
  workspace: Workspace, bases: "string[]", runs: "string[]", adapters: type({ name: "string", bytes: "number" }).array(),
  tokenizers: Tokenizer.array(), presets: "Record<string, Record<string, number>>",
});
export const Job = type({ step: "number", steps: "number", done: "boolean", workers: "number", strategy: "string", history: "number[]", tokenizer: "string", "port?": "number" }).or("null");
export const Evals = type({
  tasks: type({ id: "string", kind: "string", n: "number", "family?": "string", "rejected?": type({ file: "string", line: "number", reason: "string" }).array(), "sample?": "unknown[]" }).array(),
  results: type({ ckpt: "string", task: "string", metric: "string", score: "number | null", n: "number", "hash?": "string", "extra?": "Record<string, number>" }).array(),
  queue: type({ ckpt: "string", task: "string", prompt: "string", output: "string" }).array(),
});
export const Perf = type({
  runs: type({ label: "string", at: "number", strategy: "string", workers: "number", steps: "number", tokensPerSec: "number", stepMs: "number", verdict: "string", "share?": "Record<string, number>", "dropRate?": "number", "bytes?": { in: "number", out: "number" } }).array(),
  "live?": type({
    step: "number", tokensPerSec: "number", stepMs: "number", report: { verdict: "string" },
    "workers?": type({ "[string]": "string | number" }).array(), "coordinator?": { "[string]": { sum: "number", n: "number" } },
    "bytes?": { in: "number", out: "number" }, "memory?": { rss: "number" },
  }).or("null"),
});
export const Ok = type({ "ok?": "boolean" });

// Forms: the same validators gate what we send.
export const TrainForm = type({
  mixture: "string > 0", steps: "number.integer > 0", strategy: "'sync' | 'async'", workers: "1 <= number.integer <= 16", batch: "number.integer > 0",
  ctx: "number.integer > 0", dim: "number.integer > 0", heads: "number.integer > 0", layers: "number.integer > 0", lr: "number > 0", "init?": "string", rank: "number.integer >= 0",
  "teacher?": "string", "alpha?": "number", temp: "number > 0", backend: "string", clip: "number >= 0", noise: "number >= 0", maxEps: "number >= 0", secure: "boolean",
  viaChunks: "boolean", localSteps: "number.integer >= 1", codec: "string", checkpointing: "boolean",
});
export type TrainForm = typeof TrainForm.infer;
export type Workspace = typeof Workspace.infer;
export type Source = typeof Source.infer;
export type Mixture = typeof Mixture.infer;
export const Any = type("unknown");
