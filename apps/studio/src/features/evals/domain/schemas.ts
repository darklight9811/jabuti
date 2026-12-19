import { type } from "arktype";

export const Evals = type({
  tasks: type({ id: "string", kind: "string", n: "number", "family?": "string", "rejected?": type({ file: "string", line: "number", reason: "string" }).array(), "sample?": "unknown[]" }).array(),
  results: type({ ckpt: "string", task: "string", metric: "string", score: "number | null", n: "number", "hash?": "string", "extra?": "Record<string, number>" }).array(),
  queue: type({ ckpt: "string", task: "string", prompt: "string", output: "string" }).array(),
});
export type Ev = typeof Evals.infer;
export type Task = Ev["tasks"][number];
export type Row = Ev["results"][number];
export const Report = type({
  pass: "boolean",
  threshold: "number",
  regressions: "string[]",
  gap: "number | null",
  suites: { "[string]": { ckpt: "number | null", base: "number | null" } },
  rows: type({ task: "string", suite: "string", metric: "string", base: "number | null", score: "number | null", delta: "number | null", regressed: "boolean" }).array(),
});
export const Safety = type({ pass: "boolean", failures: "string[]", results: Evals.get("results") });
export const Try = type({ output: "string", refused: "boolean", goodRefusal: "boolean" });
export const Ran = type({ tasks: "number" });
export const KIND: Record<string, string> = { choice: "multiple choice", short: "short answer", text: "perplexity", safety: "safety", lang: "language", code: "code", human: "human rated" };
