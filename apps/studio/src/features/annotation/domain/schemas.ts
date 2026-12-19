import { type } from "arktype";

export const Instruction = type({
  id: "string",
  prompt: "string",
  response: "string",
  author: "string",
  reviews: type({ reviewer: "string", verdict: "'approve' | 'reject'", note: "string" }).array(),
  status: "'pending' | 'approved' | 'rejected'",
  at: "number",
  "lang?": "string",
  "responseLang?": "string",
  "behavior?": "string",
  "pairOf?": "string",
});
export const Preference = type({ id: "string", prompt: "string", a: "string", b: "string", chosen: "'a' | 'b' | 'tie'", rater: "string", at: "number" });
export const RedTeam = type({ id: "string", prompt: "string", output: "string", category: "string", verdict: "'safe' | 'unsafe' | 'biased'", notes: "string", author: "string", at: "number" });
export const Ann = type({
  summary: { instructions: { approved: "number", pending: "number" }, preferences: "number", redteam: type({ category: "string", total: "number", bad: "number" }).array() },
  categories: "string[]",
  instructions: Instruction.array(),
  preferences: Preference.array(),
  redteam: RedTeam.array(),
});
export type Inst = typeof Instruction.infer;
export type Pref = typeof Preference.infer;
export type Red = typeof RedTeam.infer;
export type Viewed = { kind: "inst"; x: Inst } | { kind: "pref"; x: Pref } | { kind: "red"; x: Red };
export const Pair = type({ a: "string", b: "string" });
export const Text = type({ text: "string" });
export const Lang = type({ id: "string", prompt: "string", problems: "string[]" }).array();
export const Deleted = type({ ok: "boolean" });
export const TONE = { approved: "text-primary", rejected: "text-destructive", pending: "text-muted-foreground", safe: "text-primary", unsafe: "text-destructive", biased: "text-destructive" } as const;
