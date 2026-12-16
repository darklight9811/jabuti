#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { loadWorkspace, makeBatcher, type Mixture, type SourceConfig } from "./datasets/index.ts";
import { generate } from "./inference/index.ts";
import { GPT } from "./model/index.ts";
import { get } from "./tokenizers/index.ts";
import { loadCheckpoint, saveCheckpoint, train } from "./training/index.ts";

const { positionals: [cmd], values: a } = parseArgs({
  allowPositionals: true,
  options: {
    ckpt: { type: "string" }, out: { type: "string", default: "model.ckpt" }, tokenizer: { type: "string", default: "text/bytes" },
    prompt: { type: "string", default: "" }, n: { type: "string", default: "200" }, temperature: { type: "string", default: "0.8" }, topK: { type: "string", default: "40" },
    folder: { type: "string" }, workspace: { type: "string", default: "data/workspace.json" }, mixture: { type: "string" },
    steps: { type: "string", default: "500" }, lr: { type: "string", default: "3e-3" }, batch: { type: "string", default: "8" },
    ctx: { type: "string", default: "64" }, dim: { type: "string", default: "64" }, heads: { type: "string", default: "4" }, layers: { type: "string", default: "2" },
  },
});

if (cmd === "generate") {
  const { model } = await loadCheckpoint(a.ckpt!), tok = get(a.tokenizer!);
  const out = generate(model, tok.encode(a.prompt!), { n: +a.n!, temperature: +a.temperature!, topK: +a.topK! });
  console.log(a.prompt + (tok.decode(out) as string));
} else if (cmd === "train") {
  let sources: SourceConfig[], mix: Mixture;
  if (a.folder) {
    sources = [{ id: "folder", kind: "folder", modality: "text", path: a.folder }];
    mix = { id: "adhoc", entries: [{ source: "folder", weight: 1, tokenizer: a.tokenizer! }] };
  } else {
    const w = await loadWorkspace(a.workspace!);
    sources = w.sources;
    mix = w.mixtures.find((m) => m.id === a.mixture) ?? (() => { throw new Error("pass --folder, or --mixture from the workspace"); })();
  }
  const ctx = +a.ctx!, data = await makeBatcher(sources, mix, { ctx, B: +a.batch!, seed: 1 });
  const model = new GPT({ vocab: data.vocab, ctx, dim: +a.dim!, heads: +a.heads!, layers: +a.layers! });
  const steps = +a.steps!;
  train({ model, next: data.next, steps, lr: +a.lr!, onStep: (s, l) => (s % 10 === 0 || s === steps - 1) && console.log(`step ${s} loss ${l.toFixed(3)}`) });
  await saveCheckpoint(a.out!, model, steps, { tokenizer: a.tokenizer });
  console.log(`saved ${a.out}`);
} else console.log("usage: bun src/cli.ts train --folder <dir> [--steps ..] | generate --ckpt <file> --prompt ..");
