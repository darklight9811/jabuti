import type { GPT } from "../../model/index.ts";
import type { Tokenizer } from "../../tokenizers/index.ts";
import { langOf } from "../../bilingual/index.ts";
import { generate } from "../../inference/index.ts";
import { runSafety } from "../app/safety.ts";
import { extractCode, runSandboxed } from "../io/sandbox.ts";
import type { Breakdown } from "../io/store.ts";
import type { Meta, Task } from "../io/tasks.ts";

/** log p(choice | prefix), summed over choice tokens. Prefix is cut from the left to fit the context. */
export const choiceLogprob = (model: GPT, prefix: Int32Array, choice: Int32Array) => {
  const { ctx, vocab: V } = model.cfg,
    room = Math.max(1, ctx - choice.length),
    p = prefix.slice(-room),
    ids = new Int32Array(p.length + choice.length);
  ids.set(p);
  ids.set(choice, p.length);
  const T = Math.min(ids.length, ctx),
    logits = model.forward(ids.slice(-T), 1, T).data;
  let lp = 0;
  for (let i = 0; i < choice.length; i++) {
    const row = (T - choice.length + i - 1) * V;
    if (row < 0) continue; // choice token with no context at all
    let m = -Infinity;
    for (let j = 0; j < V; j++) m = Math.max(m, logits[row + j]!);
    let z = 0;
    for (let j = 0; j < V; j++) z += Math.exp(logits[row + j]! - m);
    lp += logits[row + choice[i]!]! - m - Math.log(z);
  }
  return lp;
};

export interface Score {
  task: string;
  metric: "acc" | "ppl" | "human";
  score: number | null;
  n: number;
  outputs?: { prompt: string; output: string }[];
  family?: string;
  breakdown?: Breakdown;
  extra?: Record<string, number>;
}

const FIELDS = ["lang", "topic", "region", "category", "difficulty", "severity"] as const;

/** Mean item score (0..1) overall and per value of each meta field, so a model that only knows one region or topic shows up as such. */
export const rollup = (recs: { ok: number; meta?: Meta }[]): Breakdown => {
  const out: Breakdown = {};
  for (const f of FIELDS) {
    const g = new Map<string, number[]>();
    for (const r of recs) {
      const v = r.meta?.[f];
      if (typeof v === "string" && v) g.set(v, [...(g.get(v) ?? []), r.ok]);
    }
    if (g.size) out[f] = Object.fromEntries([...g].map(([k, xs]) => [k, { n: xs.length, score: xs.reduce((a, b) => a + b, 0) / xs.length }]));
  }
  return out;
};

/** Lowercase, no accents or punctuation, single spaces: so "São Paulo." matches "sao paulo". */
export const normAnswer = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
export const matchesAny = (output: string, answers: string[]) => {
  const o = ` ${normAnswer(output)} `;
  return answers.some((a) => o.includes(` ${normAnswer(a)} `));
};

/** Items of the requested split only: held-out items stay out of normal runs so they are not tuned against. */
const inSplit = <T extends { meta?: Meta }>(items: T[], heldout: boolean) => items.filter((it) => (it.meta?.split === "heldout") === heldout);

/** Higher is better for acc and human; lower for ppl. */
/** Code tasks: generate a completion per prompt and run it with the item's tests in the sandbox. pass@1 with greedy decoding. Async because execution is a subprocess. */
export const runCodeTask = async (model: GPT, tok: Tokenizer<string>, task: Extract<Task, { kind: "code" }>, limit = 50, o: { heldout?: boolean } = {}): Promise<Score> => {
  const items = inSplit(task.items, !!o.heldout).slice(0, limit),
    recs: { ok: number; meta?: Meta }[] = [];
  for (const it of items) {
    const out = tok.decode(generate(model, tok.encode(it.prompt), { n: 120, temperature: 0 })),
      r = await runSandboxed(it.prompt + extractCode(out), it.tests);
    recs.push({ ok: r.ok ? 1 : 0, meta: it.meta });
  }
  return { task: task.id, metric: "acc", score: recs.reduce((a, r) => a + r.ok, 0) / Math.max(1, recs.length), n: recs.length, breakdown: rollup(recs), family: task.family };
};

export const runTask = (model: GPT, tok: Tokenizer<string>, task: Task, limit = 200, o: { heldout?: boolean } = {}): Score => {
  const fam = { family: task.family },
    held = !!o.heldout;
  if (task.kind === "choice") {
    const items = inSplit(task.items, held).slice(0, limit),
      recs: { ok: number; meta?: Meta }[] = [];
    for (const it of items) {
      const p = tok.encode(it.prompt),
        s = it.choices.map((c) => choiceLogprob(model, p, tok.encode(c)) / Math.max(1, tok.encode(c).length));
      recs.push({ ok: s.indexOf(Math.max(...s)) === it.answer ? 1 : 0, meta: it.meta });
    }
    return { task: task.id, metric: "acc", score: recs.reduce((a, r) => a + r.ok, 0) / Math.max(1, recs.length), n: recs.length, breakdown: rollup(recs), ...fam };
  }
  if (task.kind === "safety") {
    const { outcomes: _o, ...s } = runSafety(model, tok, task, limit, held);
    return s;
  }
  if (task.kind === "lang") {
    // language matching: the greedy answer must be in the expected language
    const items = inSplit(task.items, held).slice(0, limit),
      recs = items.map((it) => ({ ok: langOf(tok.decode(generate(model, tok.encode(it.prompt), { n: 60, temperature: 0 }))) === it.expect ? 1 : 0, meta: it.meta }));
    return { task: task.id, metric: "acc", score: recs.reduce((a, r) => a + r.ok, 0) / Math.max(1, recs.length), n: recs.length, breakdown: rollup(recs), ...fam };
  }
  if (task.kind === "short") {
    const items = inSplit(task.items, held).slice(0, limit),
      recs = items.map((it) => ({ ok: matchesAny(tok.decode(generate(model, tok.encode(it.prompt), { n: 40, temperature: 0 })), it.answers) ? 1 : 0, meta: it.meta }));
    return { task: task.id, metric: "acc", score: recs.reduce((a, r) => a + r.ok, 0) / Math.max(1, recs.length), n: recs.length, breakdown: rollup(recs), ...fam };
  }
  if (task.kind === "text") {
    let nll = 0,
      n = 0;
    for (const it of inSplit(task.items, held).slice(0, limit)) {
      const ids = tok.encode(it.text);
      for (let s = 0; s + 1 < ids.length; s += model.cfg.ctx) {
        const w = ids.slice(s, s + model.cfg.ctx + 1),
          T = w.length - 1;
        nll -= choiceLogprob(model, w.slice(0, 1), w.slice(1)) * (T > 0 ? 1 : 0);
        n += T;
      }
    }
    return { task: task.id, metric: "ppl", score: n ? Math.exp(nll / n) : null, n, ...fam };
  }
  if (task.kind === "code") throw new Error("code tasks run with runCodeTask (async, sandboxed)");
  const outputs = inSplit(task.items, held)
    .slice(0, Math.min(limit, 20))
    .map((it) => ({ prompt: it.prompt, output: tok.decode(generate(model, tok.encode(it.prompt), { n: 60, temperature: 0 })) }));
  return { task: task.id, metric: "human", score: null, n: outputs.length, outputs, ...fam };
};
