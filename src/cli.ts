#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { generate } from "./inference/index.ts";
import { loadCheckpoint } from "./training/index.ts";
import { get } from "./tokenizers/index.ts";

const { positionals: [cmd], values: a } = parseArgs({
  allowPositionals: true,
  options: {
    ckpt: { type: "string" }, tokenizer: { type: "string", default: "text/bytes" }, prompt: { type: "string", default: "" },
    n: { type: "string", default: "200" }, temperature: { type: "string", default: "0.8" }, topK: { type: "string", default: "40" },
  },
});

if (cmd === "generate") {
  const { model } = await loadCheckpoint(a.ckpt!), tok = get(a.tokenizer!);
  const out = generate(model, tok.encode(a.prompt!), { n: +a.n!, temperature: +a.temperature!, topK: +a.topK! });
  console.log(a.prompt + (tok.decode(out) as string));
} else console.log("usage: bun src/cli.ts generate --ckpt <file> [--prompt ..] [--n ..] [--tokenizer text/bytes]");
