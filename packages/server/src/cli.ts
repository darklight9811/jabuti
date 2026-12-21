#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { newKey } from "./features/auth/index.ts";
import { loadWorkspace, makeBatcher, resolveMixture, type FlatMixture, type SourceConfig } from "./features/datasets/index.ts";
import { asynchronous, connect, Coordinator, runWorker, serve, sync } from "./features/distributed/index.ts";
import { GossipNode, GossipPeer } from "./features/gossip/index.ts";
import { generate } from "./features/inference/index.ts";
import { startInferenceNode } from "./features/inference/app/node.ts";
import { GPT } from "./features/model/index.ts";
import { ensureTokenizers, get } from "./features/tokenizers/index.ts";
import { loadCheckpoint, saveCheckpoint, train } from "./features/training/index.ts";

const {
  positionals: [cmd],
  values: a,
} = parseArgs({
  allowPositionals: true,
  options: {
    kind: { type: "string" },
    scenario: { type: "string" },
    seeds: { type: "string", default: "1" },
    lang: { type: "string", default: "en" },
    ckpt: { type: "string" },
    out: { type: "string", default: "model.ckpt" },
    tokenizer: { type: "string", default: "text/bytes" },
    prompt: { type: "string", default: "" },
    n: { type: "string", default: "200" },
    temperature: { type: "string", default: "0.8" },
    topK: { type: "string", default: "40" },
    folder: { type: "string" },
    workspace: { type: "string", default: "data/workspace.json" },
    mixture: { type: "string" },
    steps: { type: "string", default: "500" },
    lr: { type: "string", default: "3e-3" },
    batch: { type: "string", default: "8" },
    ctx: { type: "string", default: "64" },
    dim: { type: "string", default: "64" },
    heads: { type: "string", default: "4" },
    layers: { type: "string", default: "2" },
    url: { type: "string" },
    bootstrap: { type: "string" },
    rounds: { type: "string", default: "200" },
    port: { type: "string" },
    strategy: { type: "string", default: "sync" },
    base: { type: "string" },
    threshold: { type: "string" },
    host: { type: "string" },
    local: { type: "boolean" },
    join: { type: "boolean" },
  },
});

/** Data from --folder (ad-hoc) or --mixture (from the workspace file). */
const dataArgs = async (): Promise<{ sources: SourceConfig[]; mix: FlatMixture }> => {
  if (a.folder)
    return {
      sources: [{ id: "folder", kind: "folder", modality: "text", path: a.folder }],
      mix: { id: "adhoc", entries: [{ source: "folder", weight: 1, tokenizer: a.tokenizer! }] },
    };
  const w = await loadWorkspace(a.workspace!),
    mix = w.mixtures.some((m) => m.id === a.mixture) ? resolveMixture(w.mixtures, a.mixture!) : undefined;
  await ensureTokenizers(w.tokenizers);
  if (!mix) throw new Error("pass --folder, or --mixture from the workspace");
  return { sources: w.sources, mix };
};

const log = (steps: number) => (s: number, l: number) => (s % 10 === 0 || s === steps - 1) && console.log(`step ${s} loss ${l.toFixed(3)}`);

if (cmd === "generate") {
  const { model } = await loadCheckpoint(a.ckpt!),
    tok = get(a.tokenizer!);
  const out = generate(model, tok.encode(a.prompt!), { n: +a.n!, temperature: +a.temperature!, topK: +a.topK! });
  console.log(a.prompt + (tok.decode(out) as string));
} else if (cmd === "train") {
  const { sources, mix } = await dataArgs(),
    ctx = +a.ctx!,
    steps = +a.steps!;
  const data = await makeBatcher(sources, mix, { ctx, B: +a.batch!, seed: 1 });
  const model = new GPT({ vocab: data.vocab, ctx, dim: +a.dim!, heads: +a.heads!, layers: +a.layers! });
  train({ model, next: data.next, steps, lr: +a.lr!, onStep: log(steps) });
  await saveCheckpoint(a.out!, model, steps, { tokenizer: a.tokenizer });
  console.log(`saved ${a.out}`);
} else if (cmd === "coordinate") {
  const { sources, mix } = await dataArgs(),
    ctx = +a.ctx!;
  const probe = await makeBatcher(sources, mix, { ctx, B: 1, seed: 1 });
  const job = { model: { vocab: probe.vocab, ctx, dim: +a.dim!, heads: +a.heads!, layers: +a.layers! }, seed: 1, lr: +a.lr!, steps: +a.steps!, batch: +a.batch!, sources, mixture: mix };
  const key = (process.env.JABUTI_JOIN_KEY ||= newKey()); // the environment is where the library reads it
  const c = new Coordinator(job, a.strategy === "async" ? asynchronous() : sync()),
    server = serve(c, +(a.port ?? 8787), key);
  console.log(`coordinator on :${server.port} (http + ws /ws), ${a.strategy}. Workers: set JABUTI_JOIN_KEY=${key}, then bun packages/server/src/cli.ts worker --url http://localhost:${server.port}`);
  const print = log(job.steps);
  c.onStep = async (s, l) => {
    print(s, l);
    if (c.done) {
      await saveCheckpoint(a.out!, c.model, s, { tokenizer: a.tokenizer });
      console.log(`saved ${a.out}`);
      setTimeout(() => process.exit(0), 500);
    }
  };
} else if (cmd === "worker") {
  // --local: spawned by the server on its own disk. --join: joining someone else's run from the studio.
  const r = await runWorker(connect(a.url!), log(1e9), a.local ? {} : { from: a.url!.replace(/^ws/, "http").replace(/\/(ws)?$/, ""), strict: a.join });
  console.log(`worker ${r.worker} did ${r.steps} steps`);
} else if (cmd === "gossip") {
  // serverless peer: trains on --folder, averages with whoever it knows (--bootstrap url,url), learns more peers from replies
  const { sources, mix } = await dataArgs(),
    ctx = +a.ctx!,
    data = await makeBatcher(sources, mix, { ctx, B: +a.batch!, seed: 1 + Math.floor(Math.random() * 1e6) });
  const model = new GPT({ vocab: data.vocab, ctx, dim: +a.dim!, heads: +a.heads!, layers: +a.layers! }, 1); // same seed everywhere = same starting weights
  if (!process.env.JABUTI_JOIN_KEY) {
    if (a.bootstrap) throw new Error("set JABUTI_JOIN_KEY to the swarm's key (the first peer prints it)");
    console.log(`new swarm: other peers need JABUTI_JOIN_KEY=${(process.env.JABUTI_JOIN_KEY = newKey())}`);
  }
  const node = new GossipNode(new GossipPeer(`peer-${Math.random().toString(36).slice(2, 7)}`, "cli", model, data, +a.lr!), (a.bootstrap ?? "").split(",").filter(Boolean));
  node.start(+(a.port ?? 0));
  console.log(`gossip peer on ${node.url}; join others with: bun packages/server/src/cli.ts gossip --bootstrap ${node.url} --folder <dir>`);
  await node.run(+a.rounds!, (n, l) => n % 10 === 0 && console.log(`round ${n} loss ${l.toFixed(3)} peers ${node.known.size}`));
  await saveCheckpoint(a.out!, model, node.round, { tokenizer: a.tokenizer });
  console.log(`saved ${a.out}`);
  node.stop();
} else if (cmd === "infer") {
  // inference-only node: follows --url's weights, serves POST /generate
  if (!process.env.JABUTI_JOIN_KEY) throw new Error("set JABUTI_JOIN_KEY to the join key of the run you follow");
  const n = await startInferenceNode({ url: a.url!, port: +(a.port ?? 0) });
  console.log(`inference node on :${n.server.port} following ${a.url} (step ${n.step}); POST /generate {"prompt":"..","n":100} with "Authorization: Bearer <join key>"`);
} else if (cmd === "evals-gate") {
  // CI: fail when --ckpt regressed vs --base by more than --threshold (default 5%) on any shared eval task
  const r: any = await (
    await fetch(`${a.url ?? "http://localhost:3000"}/api/evals/report?ckpt=${encodeURIComponent(a.ckpt ?? "latest")}&base=${encodeURIComponent(a.base ?? "")}&threshold=${a.threshold ?? 0.05}`, {
      headers: process.env.JABUTI_TOKEN ? { authorization: `Bearer ${process.env.JABUTI_TOKEN}` } : {},
    })
  ).json();
  if (r.error) throw new Error(`${r.error} (set JABUTI_TOKEN to the token from POST /api/auth/login)`);
  console.log(r.pass ? `pass (${r.rows.length} tasks)` : `REGRESSION: ${r.regressions.join(", ")}`);
  process.exit(r.pass ? 0 : 1);
} else if (cmd === "serve" || cmd === "studio") {
  // model server (HTTP API + coordinator); the UI is apps/studio
  const { startServer } = await import("./server.ts");
  console.log(`jabuti server on http://localhost:${startServer({ port: +(a.port ?? 3000), workspacePath: a.workspace, host: a.host }).server.port}`);
} else
  console.log(
    "usage: bun packages/server/src/cli.ts evals-gate --ckpt X --base Y [--threshold 0.05] [--url http://localhost:3000] | serve [--port 3000] | train|coordinate --folder <dir> | worker --url <http://host:8787 | ws://host:8787/ws> | generate --ckpt <file> --prompt ..",
  );
