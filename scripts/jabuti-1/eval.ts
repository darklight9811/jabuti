// Scores a checkpoint on the held-out items made by gen.ts:
//   bun scripts/jabuti-1/eval.ts --ckpt <file> --tokenizer <dir> --eval <dir> --out <json> [--backend cuda|native|cpu] [--limit N]
// Every segment is scored with the gold text before it (teacher forced), greedy decoding:
//   calls: valid JSON, right tool, exactly right arguments, argument-level F1;  answers: exact match and word F1.
//   prose: loss on held-out Wikipedia/TinyStories text, to see what learning the formats cost.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { sample } from "../../packages/server/src/features/inference/index.ts";
import { loadCheckpoint } from "../../packages/server/src/features/training/index.ts";
import { evalLoss } from "../../packages/server/src/features/training/app/step.ts";
import { loadBPE } from "../../packages/server/src/features/tokenizers/index.ts";
import { useBackend } from "../../packages/server/src/features/tensor/index.ts";

const { values: a } = parseArgs({
  options: {
    ckpt: { type: "string" },
    tokenizer: { type: "string" },
    eval: { type: "string" },
    out: { type: "string" },
    backend: { type: "string", default: "native" },
    limit: { type: "string", default: "0" },
  },
});
useBackend(a.backend!);
const ck: any = await loadCheckpoint(a.ckpt!);
const model = ck.model,
  bpe = await loadBPE("bpe/jabuti8k", a.tokenizer!);
const ctx: number = model.cfg.ctx;

type Seg = { prompt: string; expect: string; kind: "call" | "answer" };
type Item = { kind: string; segments: Seg[] };
const load = (f: string, limit: number): Item[] => {
  const xs = readFileSync(join(a.eval!, f), "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as Item);
  return limit ? xs.slice(0, limit) : xs;
};

/** Greedy continuation, stopped at the end of a call or where a new section starts. */
const run = (prompt: string, kind: Seg["kind"]) => {
  const ids = bpe.encode(prompt),
    max = kind === "call" ? 260 : 140,
    out: number[] = [];
  const prompts = ids.length > ctx - max ? ids.slice(-(ctx - max)) : ids;
  for (const id of sample(model, Int32Array.from(prompts), { n: max, temperature: 0 })) {
    out.push(id);
    if (out.length % 3) continue;
    const s = bpe.decode(Int32Array.from(out)) as string;
    if (kind === "call" ? s.includes("</tool>") : /\n\n###|<tool>/.test(s)) break;
  }
  const s = bpe.decode(Int32Array.from(out)) as string;
  return kind === "call" ? s.slice(0, s.indexOf("</tool>") + 7 || undefined) : s.split(/\n\n###|<tool>/)[0]!.trim();
};

const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const f1 = (g: string[], e: string[]) => {
  if (!g.length || !e.length) return +(g.length === e.length);
  const count = new Map<string, number>();
  e.forEach((w) => count.set(w, (count.get(w) ?? 0) + 1));
  let hit = 0;
  for (const w of g) if ((count.get(w) ?? 0) > 0) (hit++, count.set(w, count.get(w)! - 1));
  const p = hit / g.length,
    r = hit / e.length;
  return p + r ? (2 * p * r) / (p + r) : 0;
};
const parse = (s: string) => {
  const m = /<tool>([\s\S]*?)<\/tool>/.exec(s);
  if (!m) return null;
  try {
    return JSON.parse(m[1]!) as { name?: string; arguments?: Record<string, unknown> };
  } catch {
    return null;
  }
};

interface Stat {
  n: number;
  [k: string]: number;
}
const stats: Record<string, Stat> = {};
const add = (group: string, m: Record<string, number>) => {
  const s = (stats[group] ??= { n: 0 });
  s.n++;
  for (const [k, v] of Object.entries(m)) s[k] = (s[k] ?? 0) + v;
};
const examples: { kind: string; prompt: string; expect: string; got: string }[] = [];

const score = (set: string, items: Item[]) => {
  const t0 = Date.now();
  items.forEach((it, i) => {
    const group = (g: string) => `${set}/${g}`;
    const tool = it.kind.startsWith("tool:") ? it.kind.split(">")[0]!.slice(5) : it.kind;
    for (const s of it.segments) {
      const got = run(s.prompt, s.kind);
      if (s.kind === "call") {
        const e = parse(s.expect)!,
          g = parse(got),
          eArgs = e.arguments ?? {},
          gArgs = g?.arguments ?? {},
          keys = new Set([...Object.keys(eArgs), ...Object.keys(gArgs)]);
        let same = 0;
        for (const k of keys) if (JSON.stringify(eArgs[k]) === JSON.stringify(gArgs[k])) same++;
        const m = { valid: +!!g, tool: +(g?.name === e.name), exact: +(JSON.stringify(g) === JSON.stringify(e)), args: keys.size ? same / keys.size : 1 };
        add(`${set}/calls`, m);
        add(group(`call:${tool}`), m);
        if (!m.exact && examples.length < 400) examples.push({ kind: `${set}:call:${tool}`, prompt: s.prompt.slice(-300), expect: s.expect, got });
      } else {
        const spurious = it.segments.length === 1 && /<tool>/.test(got) ? 1 : 0;
        const m = { exact: +(got.trim() === s.expect.trim()), f1: f1(words(got), words(s.expect)) };
        add(`${set}/answers`, m);
        add(group(`answer:${it.kind.startsWith("tool:") ? "after-tool" : it.kind}`), m);
        if (it.segments.length === 1) add(`${set}/no-tool-items`, { spurious, ...m });
        if (!m.exact && examples.length < 400) examples.push({ kind: `${set}:answer:${it.kind}`, prompt: s.prompt.slice(-300), expect: s.expect, got });
      }
    }
    if ((i + 1) % 50 === 0) console.log(`${set} ${i + 1}/${items.length} (${Math.round((Date.now() - t0) / 1000)}s)`);
  });
};

const limit = +a.limit!;
score("chat", load("chat.jsonl", limit));
score("tools", load("tools.jsonl", limit));
score("reading", load("reading.jsonl", limit));

// prose loss on held-out rows
const rows = readFileSync(join(a.eval!, "prose.jsonl"), "utf8")
  .trim()
  .split("\n")
  .map((l) => JSON.parse(l) as { text: string; lang: string });
const prose: Record<string, number[]> = {};
for (const r of limit ? rows.slice(0, limit) : rows) {
  const ids = Array.from(bpe.encode(r.text.slice(0, 300)));
  if (ids.length < 12) continue;
  const T = Math.min(ids.length - 1, 128);
  const b = { x: Int32Array.from(ids.slice(0, T)), y: Int32Array.from(ids.slice(1, T + 1)), B: 1, T };
  (prose[r.lang] ??= []).push(evalLoss(model, [b]));
}
const loss = Object.fromEntries(Object.entries(prose).map(([k, v]) => [k, +(v.reduce((s, x) => s + x, 0) / v.length).toFixed(4)]));

const table = Object.fromEntries(
  Object.entries(stats)
    .sort(([x], [y]) => x.localeCompare(y))
    .map(([g, s]) => [
      g,
      {
        n: s.n,
        ...Object.fromEntries(
          Object.entries(s)
            .filter(([k]) => k !== "n")
            .map(([k, v]) => [k, +(v / s.n).toFixed(3)]),
        ),
      },
    ]),
);
const report = { ckpt: a.ckpt, step: ck.step, cfg: model.cfg, proseLoss: loss, scores: table, failures: examples };
writeFileSync(a.out!, JSON.stringify(report, null, 1));
for (const [g, s] of Object.entries(table).filter(([g]) => /^(chat|tools|reading)\/(calls|answers|no-tool-items)$/.test(g))) console.log(g, JSON.stringify(s));
console.log("prose loss", JSON.stringify(loss));
