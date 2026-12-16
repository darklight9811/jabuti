import type { GPT } from "../model/index.ts";
import type { Tokenizer } from "../tokenizers/index.ts";
import { generate } from "../inference/index.ts";
import type { Task } from "./tasks.ts";

/** log p(choice | prefix), summed over choice tokens. Prefix is cut from the left to fit the context. */
export const choiceLogprob = (model: GPT, prefix: Int32Array, choice: Int32Array) => {
  const { ctx, vocab: V } = model.cfg, room = Math.max(1, ctx - choice.length), p = prefix.slice(-room), ids = new Int32Array(p.length + choice.length);
  ids.set(p); ids.set(choice, p.length);
  const T = Math.min(ids.length, ctx), logits = model.forward(ids.slice(-T), 1, T).data;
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

export interface Score { task: string; metric: "acc" | "ppl" | "human"; score: number | null; n: number; outputs?: { prompt: string; output: string }[] }

/** Higher is better for acc and human; lower for ppl. */
export const runTask = (model: GPT, tok: Tokenizer<string>, task: Task, limit = 200): Score => {
  if (task.kind === "choice") {
    let right = 0;
    const items = task.items.slice(0, limit);
    for (const it of items) {
      const p = tok.encode(it.prompt), s = it.choices.map((c) => choiceLogprob(model, p, tok.encode(c)) / Math.max(1, tok.encode(c).length));
      if (s.indexOf(Math.max(...s)) === it.answer) right++;
    }
    return { task: task.id, metric: "acc", score: right / Math.max(1, items.length), n: items.length };
  }
  if (task.kind === "text") {
    let nll = 0, n = 0;
    for (const it of task.items.slice(0, limit)) {
      const ids = tok.encode(it.text);
      for (let s = 0; s + 1 < ids.length; s += model.cfg.ctx) {
        const w = ids.slice(s, s + model.cfg.ctx + 1), T = w.length - 1;
        nll -= choiceLogprob(model, w.slice(0, 1), w.slice(1)) * (T > 0 ? 1 : 0);
        n += T;
      }
    }
    return { task: task.id, metric: "ppl", score: n ? Math.exp(nll / n) : null, n };
  }
  const outputs = task.items.slice(0, Math.min(limit, 20)).map((it) => ({ prompt: it.prompt, output: tok.decode(generate(model, tok.encode(it.prompt), { n: 60, temperature: 0 })) }));
  return { task: task.id, metric: "human", score: null, n: outputs.length, outputs };
};
