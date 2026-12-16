import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GPT } from "../model/index.ts";
import { get } from "../tokenizers/index.ts";
import { train } from "../training/index.ts";
import { loadTasks, rate, record, runTask, type Db } from "./index.ts";

test("choice accuracy, perplexity and human queue on a model that learned a pattern", async () => {
  const tok = get("text/bytes"), text = "abcabcabcabcabcabcabcabc", ids = tok.encode(text);
  const m = new GPT({ vocab: 256, ctx: 16, dim: 16, heads: 2, layers: 1 });
  train({ model: m, next: () => ({ x: ids.slice(0, 16), y: ids.slice(1, 17), B: 1, T: 16 }), steps: 200, lr: 3e-3 });
  const dir = mkdtempSync(join(tmpdir(), "jabuti-evals-"));
  writeFileSync(join(dir, "mc.jsonl"), JSON.stringify({ prompt: "abcabc", choices: ["a", "z"], answer: 0 }) + "\n" + JSON.stringify({ prompt: "abcab", choices: ["q", "c"], answer: 1 }) + "\n");
  writeFileSync(join(dir, "ppl.jsonl"), JSON.stringify({ text }) + "\n");
  writeFileSync(join(dir, "h.jsonl"), JSON.stringify({ prompt: "abc" }) + "\n");
  const tasks = await loadTasks(dir);
  expect(tasks.map((t) => `${t.id}:${t.kind}`)).toEqual(["h:human", "mc:choice", "ppl:text"]);
  const [h, mc, ppl] = tasks.map((t) => runTask(m, tok, t));
  expect(mc!.score).toBe(1);
  expect(ppl!.score!).toBeLessThan(2);
  expect(h!.outputs!.length).toBe(1);

  const db: Db = { results: [], outputs: [] };
  record(db, "c1", h!);
  rate(db, "c1", "h", "abc", 4);
  expect(db.results[0]!.score).toBe(4);
});
