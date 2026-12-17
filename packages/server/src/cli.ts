#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { loadWorkspace, makeBatcher, type Mixture, type SourceConfig } from "./datasets/index.ts";
import { asynchronous, connect, Coordinator, runWorker, serve, sync } from "./distributed/index.ts";
import { GossipNode, GossipPeer } from "./gossip/index.ts";
import { newIdentity } from "./governance/index.ts";
import { sign } from "./governance/index.ts";
import { answerChallenge, loadKey, nodeIdOf, signedLink, signRecoveryRegistration, signRotation, signVote } from "./identity/index.ts";
import { generate } from "./inference/index.ts";
import { startInferenceNode } from "./inference/node.ts";
import { GPT } from "./model/index.ts";
import { ensureTokenizers, get } from "./tokenizers/index.ts";
import { loadCheckpoint, saveCheckpoint, train } from "./training/index.ts";

const { positionals: [cmd], values: a } = parseArgs({
  allowPositionals: true,
  options: {
    kind: { type: "string" }, scenario: { type: "string" }, seeds: { type: "string", default: "1" }, lang: { type: "string", default: "en" },
    ckpt: { type: "string" }, out: { type: "string", default: "model.ckpt" }, tokenizer: { type: "string", default: "text/bytes" },
    prompt: { type: "string", default: "" }, n: { type: "string", default: "200" }, temperature: { type: "string", default: "0.8" }, topK: { type: "string", default: "40" },
    folder: { type: "string" }, workspace: { type: "string", default: "data/workspace.json" }, mixture: { type: "string" },
    steps: { type: "string", default: "500" }, lr: { type: "string", default: "3e-3" }, batch: { type: "string", default: "8" },
    ctx: { type: "string", default: "64" }, dim: { type: "string", default: "64" }, heads: { type: "string", default: "4" }, layers: { type: "string", default: "2" },
    url: { type: "string" }, bootstrap: { type: "string" }, rounds: { type: "string", default: "200" }, port: { type: "string" }, strategy: { type: "string", default: "sync" }, base: { type: "string" }, threshold: { type: "string" }, key: { type: "string" }, invite: { type: "string" }, reject: { type: "boolean" }, host: { type: "string" }, trustedEnv: { type: "boolean" },
  },
});

/** Data from --folder (ad-hoc) or --mixture (from the workspace file). */
const dataArgs = async (): Promise<{ sources: SourceConfig[]; mix: Mixture }> => {
  if (a.folder) return {
    sources: [{ id: "folder", kind: "folder", modality: "text", path: a.folder }],
    mix: { id: "adhoc", entries: [{ source: "folder", weight: 1, tokenizer: a.tokenizer! }] },
  };
  const w = await loadWorkspace(a.workspace!), mix = w.mixtures.find((m) => m.id === a.mixture);
  await ensureTokenizers(w.tokenizers);
  if (!mix) throw new Error("pass --folder, or --mixture from the workspace");
  return { sources: w.sources, mix };
};

const log = (steps: number) => (s: number, l: number) => (s % 10 === 0 || s === steps - 1) && console.log(`step ${s} loss ${l.toFixed(3)}`);

if (cmd === "generate") {
  const { model } = await loadCheckpoint(a.ckpt!), tok = get(a.tokenizer!);
  const out = generate(model, tok.encode(a.prompt!), { n: +a.n!, temperature: +a.temperature!, topK: +a.topK! });
  console.log(a.prompt + (tok.decode(out) as string));
} else if (cmd === "train") {
  const { sources, mix } = await dataArgs(), ctx = +a.ctx!, steps = +a.steps!;
  const data = await makeBatcher(sources, mix, { ctx, B: +a.batch!, seed: 1 });
  const model = new GPT({ vocab: data.vocab, ctx, dim: +a.dim!, heads: +a.heads!, layers: +a.layers! });
  train({ model, next: data.next, steps, lr: +a.lr!, onStep: log(steps) });
  await saveCheckpoint(a.out!, model, steps, { tokenizer: a.tokenizer });
  console.log(`saved ${a.out}`);
} else if (cmd === "coordinate") {
  const { sources, mix } = await dataArgs(), ctx = +a.ctx!;
  const probe = await makeBatcher(sources, mix, { ctx, B: 1, seed: 1 });
  const job = { model: { vocab: probe.vocab, ctx, dim: +a.dim!, heads: +a.heads!, layers: +a.layers! }, seed: 1, lr: +a.lr!, steps: +a.steps!, batch: +a.batch!, sources, mixture: mix };
  const c = new Coordinator(job, a.strategy === "async" ? asynchronous() : sync()), server = serve(c, +(a.port ?? 8787));
  console.log(`coordinator on :${server.port} (http + ws /ws), ${a.strategy}. Workers: bun packages/server/src/cli.ts worker --url http://localhost:${server.port}`);
  const print = log(job.steps);
  c.onStep = async (s, l) => {
    print(s, l);
    if (c.done) { await saveCheckpoint(a.out!, c.model, s, { tokenizer: a.tokenizer }); console.log(`saved ${a.out}`); setTimeout(() => process.exit(0), 500); }
  };
} else if (cmd === "worker") {
  const link = connect(a.url!), key = a.key ?? process.env.JABUTI_KEY; // --key: sign every push with this node's identity (needed by auth-enabled studios and coordinators)
  const node = key && (await Bun.file(`${key}.node`).exists()) ? (await Bun.file(`${key}.node`).text()).trim() : undefined;
  const r = await runWorker(key ? signedLink(link, await loadKey(key), node) : link, log(1e9));
  console.log(`worker ${r.worker} did ${r.steps} steps`);
} else if (cmd === "rotate" || cmd === "recovery" || cmd === "vote") { // key management, all through the studio API
  const base = a.url ?? "http://localhost:3000", kp = a.key ?? "data/identity/key.json", { existsSync, readFileSync, renameSync, writeFileSync } = await import("node:fs");
  const post = (p: string, b: object, t?: string, m = "POST") => fetch(`${base}/api/${p}`, { method: m, body: JSON.stringify(b), headers: t ? { authorization: `Bearer ${t}` } : {} }).then((r) => r.json() as Promise<any>);
  const node = existsSync(`${kp}.node`) ? readFileSync(`${kp}.node`, "utf8").trim() : nodeIdOf((await loadKey(kp)).publicKey); // the id stays the hash of the first key
  const old = await loadKey(kp), session = async () => { const { nonce } = await post("auth/challenge", {}); return (await post("auth/login", { node, nonce, sig: await answerChallenge(old, nonce, node) })).token as string; };
  if (cmd === "rotate") {
    const next = await newIdentity(), rec = await signRotation(old, next, node), r = await post("auth/rotate", rec);
    if (r.ok) { renameSync(kp, `${kp}.old.${rec.at}`); writeFileSync(kp, JSON.stringify(next)); writeFileSync(`${kp}.node`, node); }
    console.log(r.ok ? `rotated; node id stays ${node}; old key kept as ${kp}.old.${rec.at}` : `rotate failed: ${r.error}`);
  } else if (cmd === "recovery") { // make an offline recovery key (keep it OFF this machine) and register its public half
    const rk = await newIdentity(), r = await post("auth/recovery", { recoveryPub: rk.publicKey, sig: await signRecoveryRegistration(old, node, rk.publicKey) }, await session());
    if (r.ok) writeFileSync(`${kp}.recovery.json`, JSON.stringify(rk));
    console.log(r.ok ? `recovery key written to ${kp}.recovery.json: move it offline` : `failed: ${r.error}`);
  } else {
    const tok = await session(), { proposals } = await post("auth/proposals", {}, tok, "GET").catch(() => ({ proposals: [] })), p = proposals?.find((x: { id: string }) => x.id === a.invite);
    if (!p) console.log("no such proposal (pass --invite <proposal id>)");
    else console.log(JSON.stringify((await post("auth/vote", { id: p.id, approve: !a.reject, sig: await signVote(old, p, !a.reject) }, tok)).proposal?.status ?? "failed"));
  }
} else if (cmd === "root") { // distribution-only root: directory, auth, policy, signed manifests; no training or gradient endpoints
  const { Registry } = await import("./identity/index.ts"), { Pipeline, startRootLite } = await import("./root/index.ts"), { readFileSync, writeFileSync } = await import("node:fs");
  const dir = a.folder ?? "data/identity", key = await loadKey(`${dir}/key.json`);
  const state = (() => { try { return JSON.parse(readFileSync(`${dir}/state.json`, "utf8")); } catch { return undefined; } })(), reg = new Registry(state, {}, (s) => writeFileSync(`${dir}/state.json`, JSON.stringify(s)));
  if (!reg.nodes.size) reg.bootstrap(key.publicKey);
  const r = startRootLite({ port: +(a.port ?? 8080), reg, pipeline: new Pipeline(key), hostname: a.host ?? "0.0.0.0" });
  console.log(`root-lite on :${r.server.port}: ${r.routes.join(", ")}`);
} else if (cmd === "drill") { // bun packages/server/src/cli.ts drill list|run|report [--scenario id,id] [--seeds 1,2,3] [--lang pt]; exit code 1 when any drill fails (CI)
  const { CATALOG, runSuite, report } = await import("./simulator/abuse-drills/index.ts"), sub = process.argv[3] ?? "list";
  if (sub === "list") for (const s of CATALOG) console.log(`${s.id}\t${s.kind}\t${s.title}`);
  else if (sub === "new") console.log((await import("./simulator/abuse-drills/index.ts")).scaffold(process.argv[4] ?? "my-scenario", a.kind === "benign" ? "benign" : "attack"));
  else if (sub === "validate" || sub === "explain") { const m = await import("./simulator/abuse-drills/index.ts"); let bad = 0; for (const s of CATALOG.filter((x) => !process.argv[4] || x.id === process.argv[4])) { if (sub === "explain") console.log(m.explain(s) + "\n"); else for (const i of m.validate(s)) { console.log(`${s.id} ${i.level} ${i.id}: ${i.msg}`); if (i.level === "error") bad++; } } if (bad) process.exit(1); }
  else if (sub === "review") { const m = await import("./simulator/abuse-drills/index.ts"), sc = CATALOG.find((x) => x.id === process.argv[4]); if (!sc) { console.log("unknown scenario"); process.exit(1); } const r = new m.Review(sc, "author").report(); console.log(JSON.stringify(r.auto.filter((x) => !x.pass))); if (r.auto.some((x) => !x.pass && x.sev === "blocker")) process.exit(1); }
  else if (sub === "lint-docs") { const { readFileSync } = await import("node:fs"), r = (await import("./simulator/abuse-drills/index.ts")).lintDocs(readFileSync("docs/drills/AUTHORING.md", "utf8"), readFileSync("docs/drills/AUTHORING.pt-BR.md", "utf8")); console.log(JSON.stringify(r)); if (!r.ok) process.exit(1); }
  else { const rs = await runSuite(a.scenario?.split(","), (a.seeds ?? "1").split(",").map(Number)); console.log(sub === "report" ? report(rs, a.lang === "pt" ? "pt" : "en") : JSON.stringify(rs)); if (rs.some((r) => r.grade === "fail")) process.exit(1); }
} else if (cmd === "root-load") { // reproducible root budget table: bun packages/server/src/cli.ts root-load --rounds 100,1000,10000
  const { loadTest, budgetCheck } = await import("./root/index.ts");
  for (const n of (a.rounds ?? "100,1000").split(",")) { const r = await loadTest(+n), c = budgetCheck(r); console.log(JSON.stringify({ nodes: r.nodes, requests: r.requests, cpuMsPerReq: +r.cpuMsPerReq.toFixed(3), ramMbPerNode: +r.ramMbPerNode.toFixed(4), rssMb: Math.round(r.rssMb), p99Ms: +r.p99Ms.toFixed(2), steadyKB: Math.round(r.steady.bytes / 1024), releaseKB: Math.round(r.release.bytes / 1024), pass: c.pass, failures: c.failures })); if (!c.pass) process.exitCode = 1; }
} else if (cmd === "login") { // prints a studio session token: challenge-response with --key, no passwords
  const base = a.url ?? "http://localhost:3000", post = (p: string, b: object) => fetch(`${base}/api/auth/${p}`, { method: "POST", body: JSON.stringify(b) }).then((r) => r.json() as Promise<any>);
  const kp = a.key ?? "data/identity/key.json", id = await loadKey(kp), node = (await Bun.file(`${kp}.node`).exists()) ? (await Bun.file(`${kp}.node`).text()).trim() : nodeIdOf(id.publicKey);
  const { nonce } = await post("challenge", {}), r = await post("login", { node, nonce, sig: await answerChallenge(id, nonce, node) });
  console.log(r.token ?? `login failed: ${r.error}`);
} else if (cmd === "join") { // redeem an invite: registers --key (created if missing) under the invite's role and sponsor
  const id = await loadKey(a.key ?? "data/identity/key.json"), r: any = await (await fetch(`${a.url ?? "http://localhost:3000"}/api/auth/join`, { method: "POST", body: JSON.stringify({ token: a.invite, publicKey: id.publicKey, sig: await sign(id, `jabuti-join|${a.invite}`) }) })).json();
  console.log(r.id ? `joined as ${r.id} (${r.role})` : `join failed: ${r.error}`);
} else if (cmd === "gossip") { // serverless peer: trains on --folder, averages with whoever it knows (--bootstrap url,url), learns more peers from replies
  const { sources, mix } = await dataArgs(), ctx = +a.ctx!, data = await makeBatcher(sources, mix, { ctx, B: +a.batch!, seed: 1 + Math.floor(Math.random() * 1e6) });
  const model = new GPT({ vocab: data.vocab, ctx, dim: +a.dim!, heads: +a.heads!, layers: +a.layers! }, 1); // same seed everywhere = same starting weights
  const node = new GossipNode(new GossipPeer(`peer-${Math.random().toString(36).slice(2, 7)}`, "cli", model, data, +a.lr!, await newIdentity()), (a.bootstrap ?? "").split(",").filter(Boolean));
  node.start(+(a.port ?? 0));
  console.log(`gossip peer on ${node.url}; join others with: bun packages/server/src/cli.ts gossip --bootstrap ${node.url} --folder <dir>`);
  await node.run(+a.rounds!, (n, l) => n % 10 === 0 && console.log(`round ${n} loss ${l.toFixed(3)} peers ${node.known.size}`));
  await saveCheckpoint(a.out!, model, node.round, { tokenizer: a.tokenizer });
  console.log(`saved ${a.out}`); node.stop();
} else if (cmd === "infer") { // inference-only node: follows --url's weights, serves POST /generate
  const n = await startInferenceNode({ url: a.url!, port: +(a.port ?? 0) });
  console.log(`inference node on :${n.server.port} following ${a.url} (step ${n.step}); POST /generate {"prompt":"..","n":100}`);
} else if (cmd === "evals-gate") { // CI: fail when --ckpt regressed vs --base by more than --threshold (default 5%) on any shared eval task
  const r: any = await (await fetch(`${a.url ?? "http://localhost:3000"}/api/evals/report?ckpt=${encodeURIComponent(a.ckpt ?? "latest")}&base=${encodeURIComponent(a.base ?? "")}&threshold=${a.threshold ?? 0.05}`)).json();
  console.log(r.pass ? `pass (${r.rows.length} tasks)` : `REGRESSION: ${r.regressions.join(", ")}`);
  process.exit(r.pass ? 0 : 1);
} else if (cmd === "serve" || cmd === "studio") { // model server (HTTP API + coordinator); the UI is apps/studio
  const { startServer } = await import("./api/index.ts");
  console.log(`jabuti server on http://localhost:${startServer({ port: +(a.port ?? 3000), workspacePath: a.workspace, host: a.host, trustedEnv: a.trustedEnv }).server.port}`);
} else console.log("usage: bun packages/server/src/cli.ts evals-gate --ckpt X --base Y [--threshold 0.05] [--url http://localhost:3000] | serve [--port 3000] | train|coordinate --folder <dir> | worker --url <http://host:8787 | ws://host:8787/ws> | generate --ckpt <file> --prompt ..");
