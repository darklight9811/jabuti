// Builds jabuti-1's training data and its held-out evaluation:
//   bun scripts/jabuti-1/gen.ts <corpus dir from fetch-corpus.ts> <out dir> [--tools 40000] [--reading 40000] [--eval 300]
// train/jabuti1-tools, train/jabuti1-reading and train/jabuti1-replay are folder datasets (each file is a sample of many examples).
// eval/*.jsonl are the held-out items: other names, other values, other rows (every fifth row of each corpus) and the last phrasing of every template.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { render, Rng, type Turn } from "./lib.ts";
import { clip, loadCorpus, readingTurn, READING_KINDS } from "./reading.ts";
import { chatConv, renderConv } from "./chat.ts";
import { toolTurn } from "./tools.ts";

const [corpusDir = "corpus", outDir = "out"] = process.argv.slice(2).filter((x) => !x.startsWith("--"));
const opt = (name: string, d: number) => +(process.argv[process.argv.indexOf(`--${name}`) + 1] || d);
const nTools = opt("tools", 40000),
  nReading = opt("reading", 40000),
  nChat = opt("chat", 60000),
  nEval = opt("eval", 300),
  seed = opt("seed", 0);

const write = (dir: string, texts: Iterable<string>, bytes = 800_000) => {
  mkdirSync(dir, { recursive: true });
  let part = 0,
    buf: string[] = [],
    size = 0;
  const flush = () => {
    if (!buf.length) return;
    writeFileSync(join(dir, `part-${String(part++).padStart(3, "0")}.txt`), buf.join(""));
    buf = [];
    size = 0;
  };
  for (const t of texts) {
    buf.push(t);
    if ((size += t.length) > bytes) flush();
  }
  flush();
  return part;
};
function* take(n: number, f: () => string) {
  for (let i = 0; i < n; i++) yield f();
}

const train = loadCorpus(corpusDir, false),
  held = loadCorpus(corpusDir, true);
console.log(`corpus: ${train.rows.length} training rows, ${held.rows.length} held-out rows`);

const rT = new Rng(1 + seed),
  rR = new Rng(2 + seed),
  rC = new Rng(4 + seed);
const tools = write(
  join(outDir, "train/jabuti1-tools"),
  take(nTools, () => render(toolTurn(rT, false, train))),
);
const reading = write(
  join(outDir, "train/jabuti1-reading"),
  take(nReading, () => render(readingTurn(rR, false, train))),
);

const chat = write(
  join(outDir, "train/jabuti1-chat"),
  take(nChat, () => renderConv(chatConv(rC, false, train)).full),
);

// replay: plain text from the same corpora, so the model keeps writing prose while it learns the formats
const replay: string[] = [];
for (const f of readdirSync(corpusDir).filter((x) => x.endsWith(".json"))) {
  const j = JSON.parse(readFileSync(join(corpusDir, f), "utf8")) as { rows: { text: string }[] };
  j.rows.forEach((x, i) => {
    if (i % 5 !== 4)
      replay.push(
        `${clip(
          x.text
            .split(/\n\s*\n/)
            .slice(0, 3)
            .join("\n\n"),
          2500,
        )}\n\n`,
      );
  });
}
const replayParts = write(join(outDir, "train/jabuti1-replay"), new Rng(3).shuffle(replay));
console.log(`train: ${chat} chat files, ${tools} tool files, ${reading} reading files, ${replayParts} replay files`);

/** An evaluation item: what the model is shown up to each place it has to write, and what it should write there. */
const item = (t: Turn & { kind?: string }) => {
  const full = render(t),
    head = full.slice(0, full.indexOf("### Resposta:\n") + "### Resposta:\n".length),
    segments: { prompt: string; expect: string; kind: "call" | "answer" }[] = [];
  let prompt = head;
  for (const s of t.steps ?? []) {
    const call = `<tool>${JSON.stringify(s.call)}</tool>`;
    segments.push({ prompt, expect: call, kind: "call" });
    prompt += `${call}\n\n### Resultado:\n${s.result.slice(0, 800)}\n\n### Resposta:\n`;
  }
  segments.push({ prompt, expect: t.answer, kind: "answer" });
  return { kind: t.kind ?? (t.steps?.length ? `tool:${t.steps.map((s) => s.call.name).join(">")}` : t.tools ? "no-tool" : "plain"), segments };
};
const eT = new Rng(101),
  eR = new Rng(102);
mkdirSync(join(outDir, "eval"), { recursive: true });
writeFileSync(join(outDir, "eval/tools.jsonl"), Array.from({ length: nEval * 2 }, () => JSON.stringify(item(toolTurn(eT, true, held)))).join("\n") + "\n");
// reading: the same number of every kind, so the scores can be compared
writeFileSync(
  join(outDir, "eval/reading.jsonl"),
  READING_KINDS.flatMap((k) => Array.from({ length: Math.ceil(nEval / 6) }, () => JSON.stringify(item(readingTurn(eR, true, held, k === "keep" ? "keep" : k))))).join("\n") + "\n",
);
// chat: only the last turn is scored: it has to search (or not) and answer from the result
const eC = new Rng(103);
writeFileSync(
  join(outDir, "eval/chat.jsonl"),
  Array.from({ length: nEval * 3 }, () => {
    const c = chatConv(eC, true, held),
      { head } = renderConv(c),
      segments: { prompt: string; expect: string; kind: "call" | "answer" }[] = [];
    let prompt = head;
    for (const s of c.steps) {
      const call = `<tool>${JSON.stringify(s.call)}</tool>`;
      segments.push({ prompt, expect: call, kind: "call" });
      prompt += `${call}\n\n### Resultado:\n${s.result.slice(0, 800)}\n\n### Resposta:\n`;
    }
    segments.push({ prompt, expect: c.answer, kind: "answer" });
    return JSON.stringify({ kind: c.kind, turns: c.prior.length, segments });
  }).join("\n") + "\n",
);
// language-model sanity: held-out prose (perplexity is compared with the base model)
writeFileSync(join(outDir, "eval/prose.jsonl"), held.rows.map((x) => JSON.stringify({ text: x.text, lang: x.lang })).join("\n") + "\n");
console.log("eval written");
