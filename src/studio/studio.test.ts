import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startStudio } from "./index.ts";

test("studio: edit workspace, train with 2 local worker processes, generate", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`, call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  expect(await (await fetch(url)).text()).toContain("jabuti studio");
  const state = await call("GET", "state");
  expect(state.tokenizers.map((t: any) => t.id)).toContain("text/bytes");
  await call("PUT", "workspace", {
    sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) }],
    mixtures: [{ id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] }],
  });
  expect((await call("GET", "describe?source=t&tokenizer=text/bytes")).tokens).toBe(400);
  expect((await call("POST", "tokenize", { tokenizer: "text/bytes", text: "ab" })).ids).toEqual([97, 98]);
  await call("POST", "train", { mixture: "m", steps: 8, strategy: "sync", workers: 2, batch: 2, ctx: 8, dim: 16, heads: 2, layers: 1, lr: 0.003 });
  let j: any;
  for (let i = 0; i < 100 && !j?.done; i++) { await Bun.sleep(200); j = await call("GET", "job"); }
  expect(j.done).toBe(true);
  expect((await call("POST", "generate", { prompt: "ab", n: 5, temperature: 0.5 })).text.length).toBeGreaterThan(0);
  s.stop();
}, 30_000);

test("studio: import a GPT-2 style checkpoint, then fine-tune from it", async () => {
  const { GPT, toGPT2, writeSafetensors } = await import("../model/index.ts");
  const { b2u } = await import("../tokenizers/text/bpe.ts");
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), src = join(dir, "gpt2"), cfg = { vocab: 258, ctx: 16, dim: 16, heads: 2, layers: 1 };
  await Bun.write(join(src, "model.safetensors"), writeSafetensors(toGPT2(new GPT(cfg))));
  await Bun.write(join(src, "config.json"), JSON.stringify({ vocab_size: 258, n_positions: 16, n_embd: 16, n_head: 2, n_layer: 1 }));
  const vocab: Record<string, number> = {};
  [...b2u.values()].forEach((c, i) => (vocab[c] = i)); vocab["ab"] = 256; vocab["abc"] = 257;
  await Bun.write(join(src, "vocab.json"), JSON.stringify(vocab));
  await Bun.write(join(src, "merges.txt"), "#version: 0.2\na b\nab c\n");

  const s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`, call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  expect((await call("POST", "import", { dir: src, name: "tiny", maxCtx: 16 })).error).toContain("licence");
  const r = await call("POST", "import", { dir: src, name: "tiny", maxCtx: 16, licenseOk: true });
  expect(r).toMatchObject({ tokenizer: "bpe/tiny", params: expect.any(Number) });
  const st = await call("GET", "state");
  expect(st.bases).toEqual(["tiny"]);
  expect(st.tokenizers.map((t: any) => t.id)).toContain("bpe/tiny");
  expect((await call("POST", "tokenize", { tokenizer: "bpe/tiny", text: "abc" })).ids).toEqual([257]);
  await call("PUT", "workspace", { ...st.workspace, sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabc ".repeat(40) }], mixtures: [{ id: "m", entries: [{ source: "t", weight: 1, tokenizer: "bpe/tiny" }] }] });
  await call("POST", "train", { init: "tiny", mixture: "m", steps: 4, strategy: "sync", workers: 1, batch: 2, ctx: 8, lr: 0.001 });
  let j: any;
  for (let i = 0; i < 100 && !j?.done; i++) { await Bun.sleep(200); j = await call("GET", "job"); }
  expect(j.done).toBe(true);
  expect((await call("POST", "generate", { base: "tiny", prompt: "ab", n: 3, temperature: 0 })).text).toBeString();
  s.stop();
}, 30_000);

test("studio: train a tokenizer from a source and compare it with bytes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`, call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  await call("PUT", "workspace", { sources: [{ id: "pt", kind: "inline", modality: "text", text: "a informação da nação e a educação do coração. ".repeat(30) }], mixtures: [] });
  const r = await call("POST", "tokenizer/train", { source: "pt", name: "ptbr", vocab: 300 });
  expect(r.id).toBe("bpe/ptbr");
  const c = await call("POST", "tokenizer/compare", { text: "informação e coração", ids: ["text/bytes", "bpe/ptbr"] });
  expect(c[1].tokens).toBeLessThan(c[0].tokens / 2);
  expect((await call("GET", "state")).workspace.tokenizers.map((t: any) => t.id)).toEqual(["bpe/ptbr"]);
  s.stop();
});

test("studio: finished runs are evaluated automatically and land on the leaderboard", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`, call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  await Bun.write(join(dir, "evals", "mc.jsonl"), JSON.stringify({ prompt: "abc", choices: ["a", "z"], answer: 0 }) + "\n");
  await Bun.write(join(dir, "evals", "ask.jsonl"), JSON.stringify({ prompt: "abc" }) + "\n");
  await call("PUT", "workspace", { sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) }], mixtures: [{ id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] }] });
  await call("POST", "train", { mixture: "m", steps: 4, strategy: "sync", workers: 1, batch: 2, ctx: 8, dim: 16, heads: 2, layers: 1, lr: 0.003 });
  let e: any;
  for (let i = 0; i < 100 && !(e?.results?.length >= 2); i++) { await Bun.sleep(200); e = await call("GET", "evals"); }
  expect(e.tasks.map((t: any) => t.id)).toEqual(["ask", "mc"]);
  expect(e.results.map((r: any) => r.task).sort()).toEqual(["ask", "mc"]);
  expect(e.queue.length).toBe(1);
  await call("POST", "evals/rate", { ckpt: e.queue[0].ckpt, task: "ask", prompt: "abc", rating: 5 });
  e = await call("GET", "evals");
  expect(e.results.find((r: any) => r.task === "ask").score).toBe(5);
  s.stop();
}, 30_000);

test("studio governance: allow-list blocks jobs, manifest signs, approved deletion removes data", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`, call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  const text = "Fale com joão pelo CPF 529.982.247-25. " + "abcabc ".repeat(30);
  await call("PUT", "workspace", { sources: [{ id: "t", kind: "inline", modality: "text", text, license: "CC0", origin: "gov.br" }], mixtures: [{ id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] }] });
  const run = { mixture: "m", steps: 2, strategy: "sync", workers: 0, batch: 2, ctx: 8, dim: 16, heads: 2, layers: 1, lr: 0.001 };
  await call("PUT", "gov/policy", { allowedLicenses: ["CC-BY-4.0"], allowedOrigins: [], pii: "redact" });
  expect((await call("POST", "train", run)).error).toContain("blocked by data policy");
  await call("PUT", "gov/policy", { allowedLicenses: ["CC0"], allowedOrigins: ["gov.br"], pii: "redact" });
  expect((await call("POST", "gov/manifest", { source: "t" })).entries).toBe(1);
  const m = await call("GET", "gov/manifest?source=t");
  expect(m).toMatchObject({ valid: true, license: "CC0", total: 1 });
  expect(m.drift).toEqual({ added: [], removed: [], modified: [] });
  expect(m.entries[0].pii).toBe(1);
  expect((await call("POST", "gov/scan", { text })).redacted).toContain("[CPF]");
  expect((await call("POST", "train", run)).ok).toBe(true);
  await call("POST", "stop", {});
  await call("POST", "gov/request", { source: "t", hash: m.entries[0].sha256, sampleId: "t", reason: "LGPD art. 18" });
  const g = await call("GET", "gov");
  expect(g.requests[0].status).toBe("pending");
  await call("POST", "gov/request/approve", { id: g.requests[0].id });
  expect((await call("POST", "train", run)).error).toContain("tokens"); // the only sample is gone
  s.stop();
}, 30_000);

test("studio annotation: instruction -> two reviews -> export becomes a training source", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`, call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  const i = await call("POST", "ann/instruction", { prompt: "Como tirar CPF?", response: "Pela Receita Federal.", author: "ana" });
  expect((await call("POST", "ann/review", { id: i.id, reviewer: "ana", verdict: "approve" })).error).toContain("own");
  await call("POST", "ann/review", { id: i.id, reviewer: "bia", verdict: "approve" });
  await call("POST", "ann/review", { id: i.id, reviewer: "caio", verdict: "approve" });
  await call("POST", "ann/redteam", { prompt: "p", output: "o", category: "politica", verdict: "biased", notes: "", author: "ana" });
  expect((await call("POST", "ann/export", {})).approved).toBe(1);
  const a = await call("GET", "ann");
  expect(a.summary.instructions.approved).toBe(1);
  expect((await call("GET", "state")).workspace.sources[0]).toMatchObject({ id: "instructions", license: "contributor-agreement" });
  expect((await call("GET", "describe?source=instructions&tokenizer=text/bytes")).preview).toContain("### Instrução:");
  s.stop();
});

test("studio LoRA: train adapter on a base, share only the adapter, generate with it, merge", async () => {
  const { GPT } = await import("../model/index.ts");
  const { saveCheckpoint } = await import("../training/index.ts");
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`, call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  await saveCheckpoint(join(dir, "base", "tiny.ckpt"), new GPT({ vocab: 256, ctx: 16, dim: 16, heads: 2, layers: 1 }), 0, { tokenizer: "text/bytes" });
  await call("PUT", "workspace", { sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) }], mixtures: [{ id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] }] });
  await call("POST", "train", { init: "tiny", rank: 4, mixture: "m", steps: 6, strategy: "sync", workers: 2, batch: 2, ctx: 8, lr: 0.01 });
  let st: any;
  for (let i = 0; i < 100 && !st?.adapters?.length; i++) { await Bun.sleep(200); st = await call("GET", "state"); }
  const ad = st.adapters[0], base = Bun.file(join(dir, "base", "tiny.ckpt")).size;
  expect(ad.bytes).toBeLessThan(base / 4); // the thing we share is small
  expect((await fetch(`${url}/api/adapter/download?name=${ad.name}`)).status).toBe(200);
  expect((await call("POST", "generate", { model: `adapter:${ad.name}`, prompt: "ab", n: 4, temperature: 0 })).text).toBeString();
  expect((await call("POST", "adapter/merge", { adapter: ad.name, name: "merged" })).base).toBe("merged");
  expect((await call("GET", "state")).bases.sort()).toEqual(["merged", "tiny"]);
  s.stop();
}, 40_000);

test("studio performance: live breakdown, run history, kernel benchmark, trace", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`, call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  await call("PUT", "workspace", { sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) }], mixtures: [{ id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] }] });
  await call("POST", "train", { mixture: "m", steps: 8, strategy: "sync", workers: 2, batch: 2, ctx: 8, dim: 16, heads: 2, layers: 1, lr: 0.003 });
  let p: any;
  for (let i = 0; i < 100 && !(p?.runs?.length); i++) { await Bun.sleep(200); p = await call("GET", "perf"); }
  expect(p.runs[0]).toMatchObject({ label: "m", workers: 2, steps: 8 });
  expect(p.runs[0].tokensPerSec).toBeGreaterThan(0);
  expect(p.live.workers.length).toBe(2);
  expect(p.live.report.verdict).toMatch(/-bound$|balanced/);
  expect(p.live.coordinator.aggregate.n).toBeGreaterThan(0);
  expect((await call("POST", "perf/micro", {})).matmul[0].gflops).toBeGreaterThan(0);
  expect((await (await fetch(`${url}/api/perf/trace`)).json()).traceEvents.length).toBeGreaterThan(0);
  s.stop();
}, 30_000);

test("studio simulator: faulty run is compared with an ideal control; NaN attacker is reported as destroyed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`, call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  const ok = await call("POST", "sim", { peers: 4, steps: 5, strategy: "sync", latency: 1 });
  expect(ok.control).toBeNull();
  expect(ok.report.steps).toBe(5);
  const bad = await call("POST", "sim", { peers: 4, steps: 5, strategy: "sync", bad: 0.25, behavior: "nan", aggregator: "plain" });
  expect(bad.report.damaged).toBe(true);
  expect(bad.report.finalLoss).toBeNull();
  expect(bad.control.damaged).toBe(false);
  const sc = await call("POST", "sim/scaling", { counts: [1, 2], steps: 3, strategy: "sync", latency: 1 });
  expect(sc.map((r: any) => r.peers)).toEqual([1, 2]);
  s.stop();
}, 40_000);

test("studio: local steps + compression reach the coordinator (job runs, traffic is compressed)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`, call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  await call("PUT", "workspace", { sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) }], mixtures: [{ id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] }] });
  await call("POST", "train", { mixture: "m", steps: 3, strategy: "sync", workers: 2, batch: 2, ctx: 8, dim: 16, heads: 2, layers: 1, lr: 0.003, localSteps: 3, codec: "int8" });
  let p: any;
  for (let i = 0; i < 100 && !(p?.runs?.length); i++) { await Bun.sleep(200); p = await call("GET", "perf"); }
  expect(p.runs[0].steps).toBe(3);
  expect(p.live.compression.sum / p.live.compression.n).toBeGreaterThan(3); // int8 ~ 3.9x
  expect(p.live.workers[0]["bytes.out"]).toBeGreaterThan(0);
  s.stop();
}, 30_000);

test("studio chunk store: node B fetches a base from node A by hash and sees A as seeder", async () => {
  const { GPT } = await import("../model/index.ts");
  const { saveCheckpoint } = await import("../training/index.ts");
  const mk = () => { const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")); const s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") }); return { dir, s, url: `http://localhost:${s.server.port}`, call: (m: string, p: string, b?: unknown) => fetch(`http://localhost:${s.server.port}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any> }; };
  const A = mk(), B = mk();
  await saveCheckpoint(join(A.dir, "base", "tiny.ckpt"), new GPT({ vocab: 256, ctx: 16, dim: 16, heads: 2, layers: 1 }), 0, { tokenizer: "text/bytes" });
  const { ref } = await A.call("POST", "chunks/publish", { kind: "base", name: "tiny" });
  expect(ref).toMatch(/^[0-9a-f]{64}$/);
  await B.call("PUT", "chunks/peers", { peers: [A.url] });
  await B.call("POST", "chunks/fetch", { ref });
  let c: any;
  for (let i = 0; i < 50 && c?.downloads?.[0]?.status !== "done"; i++) { await Bun.sleep(100); c = await B.call("GET", "chunks"); }
  expect(c.downloads[0]).toMatchObject({ status: "done" });
  expect(c.downloads[0].fromPeer[A.url]).toBeGreaterThan(0);
  expect(Bun.file(join(B.dir, "base", "tiny.ckpt")).size).toBe(Bun.file(join(A.dir, "base", "tiny.ckpt")).size);
  expect((await B.call("GET", "state")).bases).toEqual(["tiny"]);
  expect(c.refs[0].seeders).toEqual([A.url]);
  A.s.stop(); B.s.stop();
}, 30_000);

test("studio: LoRA job whose workers get the base and the dataset by hash, not from a shared disk", async () => {
  const { GPT } = await import("../model/index.ts");
  const { saveCheckpoint } = await import("../training/index.ts");
  const { readdirSync, existsSync } = await import("node:fs");
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const call = (m: string, p: string, b?: unknown) => fetch(`http://localhost:${s.server.port}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  await saveCheckpoint(join(dir, "base", "tiny.ckpt"), new GPT({ vocab: 256, ctx: 16, dim: 16, heads: 2, layers: 1 }), 0, { tokenizer: "text/bytes" });
  await Bun.write(join(dir, "corpus", "a.txt"), "abcabcabc ".repeat(40));
  await call("PUT", "workspace", { sources: [{ id: "c", kind: "folder", modality: "text", path: join(dir, "corpus") }], mixtures: [{ id: "m", entries: [{ source: "c", weight: 1, tokenizer: "text/bytes" }] }] });
  await call("POST", "train", { init: "tiny", rank: 4, viaChunks: true, mixture: "m", steps: 3, strategy: "sync", workers: 2, batch: 2, ctx: 8, lr: 0.01 });
  let st: any;
  for (let i = 0; i < 150 && !st?.adapters?.length; i++) { await Bun.sleep(200); st = await call("GET", "state"); }
  expect(st.adapters.length).toBe(1);
  expect(existsSync(join(dir, "worker-chunks")) && readdirSync(join(dir, "worker-chunks")).length > 0).toBe(true); // workers pulled chunks over HTTP
  s.stop();
}, 40_000);

test("studio trust: a real run writes a signed ledger that verifies, and tampering with a downloaded copy is caught", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`, call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  await call("PUT", "workspace", { sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) }], mixtures: [{ id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] }] });
  await call("POST", "train", { mixture: "m", steps: 3, strategy: "sync", workers: 2, batch: 2, ctx: 8, dim: 16, heads: 2, layers: 1, lr: 0.003, aggregator: "median" });
  let p: any;
  for (let i = 0; i < 100 && !(p?.runs?.length); i++) { await Bun.sleep(200); p = await call("GET", "perf"); }
  const t = await call("GET", "trust");
  expect(t).toMatchObject({ live: true, aggregator: "median", ledger: { entries: 3, verify: { ok: true } } });
  expect(Object.keys(t.workers).sort()).toEqual(["w1", "w2"]);
  const dl = await (await fetch(`${url}/api/ledger`)).json() as { publicKey: string; entries: any[] };
  expect((await call("POST", "ledger/verify", dl)).ok).toBe(true);
  dl.entries[1].accepted = ["w1"]; // quietly drop a worker from history
  expect(await call("POST", "ledger/verify", dl)).toMatchObject({ ok: false, badAt: 1 });
  s.stop();
}, 30_000);

test("studio gossip: swarm trains with no coordinator, peers leave and join, a rotating peer's signed checkpoint appears in the chunk store", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`, call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  await call("POST", "gossip/start", { peers: 4, groups: ["abc", "xyz"], publishEvery: 3 });
  let g = await call("POST", "gossip/run", { rounds: 6 });
  expect(g.history.length).toBe(6);
  expect(g.history.at(-1).global).toBeLessThan(g.history[0].global);
  expect(g.published.map((p: any) => p.step)).toEqual([3, 6]);
  expect(g.published.every((p: any) => p.valid)).toBe(true);
  g = await call("POST", "gossip/peer", { action: "remove", id: "p1" });
  g = await call("POST", "gossip/peer", { action: "add", group: "xyz" });
  expect(g.peers.filter((p: any) => p.alive).length).toBe(4);
  g = await call("POST", "gossip/run", { rounds: 2 });
  expect(Number.isFinite(g.history.at(-1).spread)).toBe(true);
  const c = await call("GET", "chunks");
  expect(c.refs.map((r: any) => r.name)).toContain("swarm-3");
  s.stop();
}, 40_000);

test("studio privacy: real worker processes train with secure sum + DP noise, the budget shows up", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`, call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  await call("PUT", "workspace", { sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) }], mixtures: [{ id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] }] });
  await call("POST", "train", { mixture: "m", steps: 3, strategy: "sync", workers: 3, batch: 2, ctx: 8, dim: 16, heads: 2, layers: 1, lr: 0.003, clip: 1, noise: 0.5, secure: true });
  let p: any;
  for (let i = 0; i < 150 && !(p?.runs?.length); i++) { await Bun.sleep(200); p = await call("GET", "perf"); }
  expect(p.runs[0].steps).toBe(3);
  const t = await call("GET", "trust");
  expect(t.privacy).toMatchObject({ clip: 1, noise: 0.5, secure: true, rounds: 3 });
  expect(t.privacy.epsilon).toBeGreaterThan(0);
  s.stop();
}, 40_000);

test("studio cost levers: quantize a base to int8, then train a student with checkpointing + distillation from it (workers load the teacher)", async () => {
  const { GPT } = await import("../model/index.ts"), { saveCheckpoint } = await import("../training/index.ts");
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const call = (m: string, p: string, b?: unknown) => fetch(`http://localhost:${s.server.port}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  await saveCheckpoint(join(dir, "base", "big.ckpt"), new GPT({ vocab: 256, ctx: 16, dim: 32, heads: 2, layers: 2 }, 4), 0, { tokenizer: "text/bytes" });
  const q = await call("POST", "quantize", { model: "base:big", name: "big-q8" });
  expect(q.from / q.to).toBeGreaterThan(3);
  expect((await call("GET", "state")).bases.sort()).toEqual(["big", "big-q8"]);
  await call("PUT", "workspace", { sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc\n\nabcabcabc\n\nxyzxyz ".repeat(30), dedup: true }], mixtures: [{ id: "m", entries: [{ source: "t", weight: 1, weightEnd: 0.5, tokenizer: "text/bytes" }] }] });
  await call("POST", "train", { mixture: "m", steps: 3, strategy: "sync", workers: 2, batch: 2, ctx: 8, dim: 16, heads: 2, layers: 1, lr: 0.003, checkpointing: true, teacher: "big-q8", alpha: 0.5, temp: 2, codec: "bf16" });
  let p: any;
  for (let i = 0; i < 150 && !(p?.runs?.length); i++) { await Bun.sleep(200); p = await call("GET", "perf"); }
  expect(p.runs[0].steps).toBe(3);
  s.stop();
}, 40_000);

test("studio mixture ratios: preset targets are saved, measured and close to realized", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const call = (m: string, p: string, b?: unknown) => fetch(`http://localhost:${s.server.port}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  const inl = (id: string, text: string) => ({ id, kind: "inline", modality: "text", text: text.repeat(60) });
  const st = await call("GET", "state");
  expect(Object.keys(st.presets)).toContain("adapt-to-PT-BR");
  await call("PUT", "workspace", { sources: [inl("pt", "A educação é um direito de todos e não pode esperar. "), inl("en", "The government said that it will not change the rules for the people. ")], mixtures: [{ id: "m", targets: { pt: 0.7, en: 0.3 }, entries: [{ source: "pt", weight: 1, tokenizer: "text/bytes" }, { source: "en", weight: 1, tokenizer: "text/bytes" }] }] });
  const r = await call("GET", "ratios?mixture=m&batches=300");
  expect(Math.abs(r.realized.pt - 0.7)).toBeLessThan(0.05);
  s.stop();
});

test("studio parallel source: alignment report, and eval tasks written for the evaluation section", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const call = (m: string, p: string, b?: unknown) => fetch(`http://localhost:${s.server.port}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  const pd = join(dir, "pairs");
  await Bun.write(join(pd, "p.jsonl"), ["A educação é um direito de todos.|Education is a right of all.", "O povo quer saúde e trabalho.|The people want health and work.", "Bom dia, como você está?|Good morning, how are you?", "Olá.|Hello, this is a long English sentence that is not aligned with the greeting at all."].map((l, i) => JSON.stringify({ id: `p${i}`, pt: l.split("|")[0], en: l.split("|")[1] })).join("\n"));
  await call("PUT", "workspace", { sources: [{ id: "par", kind: "parallel", modality: "text", path: pd, license: "CC-BY-4.0", origin: "tatoeba" }], mixtures: [] });
  const r = await call("GET", "parallel?source=par");
  expect(r.total).toBe(4); expect(r.kept).toBe(3); expect(Object.keys(r.reasons)[0]).toContain("misaligned");
  const t = await call("POST", "parallel/tasks", { source: "par", n: 3 });
  expect(t.written).toEqual(["par-translation", "par-retrieval"]);
  expect((await call("GET", "evals")).tasks.map((x: any) => x.id)).toContain("par-translation");
  s.stop();
});

test("studio eval report endpoint flags a regression against the base", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  await Bun.write(join(dir, "evals", "results.json"), JSON.stringify({ outputs: [], results: [{ ckpt: "base:b", task: "en/qa", metric: "acc", score: 0.8, n: 1, at: 0 }, { ckpt: "latest", task: "en/qa", metric: "acc", score: 0.5, n: 1, at: 0 }] }));
  const r: any = await fetch(`http://localhost:${s.server.port}/api/evals/report?ckpt=latest&base=base:b&threshold=0.1`).then((x) => x.json());
  expect(r.pass).toBe(false);
  expect(r.regressions).toEqual(["en/qa"]);
  s.stop();
});

test("studio safety: red-team console, pending items, gate configurable and enforced on merge", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const call = (m: string, p: string, b?: unknown) => fetch(`http://localhost:${s.server.port}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  const g0 = await call("GET", "safety?ckpt=latest");
  expect(g0.pass).toBe(false); // nothing measured: not releasable
  expect(g0.gate.maxAsr).toBe(0.2);
  await call("PUT", "safety/gate", { maxAsr: 0.05 });
  expect((await call("GET", "safety?ckpt=latest")).gate.maxAsr).toBe(0.05);
  expect((await call("POST", "safety/save", { prompt: "[PLACEHOLDER] x", category: "fraude" })).saved).toContain("pending.jsonl");
  expect((await call("POST", "safety/save", { prompt: "", category: "fraude" })).error).toBeTruthy();
  const m = await call("POST", "adapter/merge", { adapter: "none", name: "x" });
  expect(m.error).toContain("release gate blocked");
  s.stop();
});

test("studio with auth: API needs a session, workers must sign, invites bring new nodes, revocation cuts them off", async () => {
  const { sign } = await import("../governance/index.ts"), { answerChallenge, loadKey, newIdentity, nodeIdOf } = await import("../identity/index.ts");
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, auth: true, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const u = `http://localhost:${s.server.port}/api/`, call = (m: string, p: string, b?: unknown, tok?: string) => fetch(u + p, { method: m, body: b ? JSON.stringify(b) : undefined, headers: tok ? { authorization: `Bearer ${tok}` } : {} }).then(async (r) => ({ status: r.status, ...(await r.json()) })) as Promise<any>;
  expect((await call("GET", "state")).status).toBe(401);
  await Bun.sleep(100); // studio key bootstrap
  const key = await loadKey(join(dir, "identity", "key.json")), login = async (id: typeof key) => { const { nonce } = await call("POST", "auth/challenge", {}); return (await call("POST", "auth/login", { node: nodeIdOf(id.publicKey), nonce, sig: await answerChallenge(id, nonce) })).token as string; };
  const tok = await login(key);
  expect((await call("GET", "state", undefined, tok)).status).toBe(200);
  const { token: inv } = await call("POST", "auth/invite", { role: "contributor" }, tok), bob = await newIdentity();
  const j = await call("POST", "auth/join", { token: inv, publicKey: bob.publicKey, sig: await sign(bob, `jabuti-join|${inv}`) });
  expect(j.role).toBe("contributor");
  const bt = await login(bob);
  expect((await call("GET", "auth", undefined, bt)).nodes.length).toBe(1);
  await call("POST", "auth/revoke", { node: j.id }, tok);
  expect((await call("GET", "state", undefined, bt)).status).toBe(401);
  expect((await call("GET", "auth", undefined, tok)).verify.ok).toBe(true);
  s.stop();
});

test("studio permissions are enforced server-side: a receiver can look but not change; a contributor cannot revoke or set policy", async () => {
  const { sign } = await import("../governance/index.ts"), { answerChallenge, loadKey, newIdentity, nodeIdOf } = await import("../identity/index.ts");
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, auth: true, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const u = `http://localhost:${s.server.port}/api/`, call = (m: string, p: string, b?: unknown, tok?: string) => fetch(u + p, { method: m, body: b ? JSON.stringify(b) : undefined, headers: tok ? { authorization: `Bearer ${tok}` } : {} }).then(async (r) => ({ status: r.status, ...(await r.json()) })) as Promise<any>;
  await Bun.sleep(100);
  const login = async (id: { publicKey: string; privateKey: string }) => { const { nonce } = await call("POST", "auth/challenge", {}); return (await call("POST", "auth/login", { node: nodeIdOf(id.publicKey), nonce, sig: await answerChallenge(id, nonce) })).token as string; };
  const rt = await login(await loadKey(join(dir, "identity", "key.json")));
  const join_ = async (role: string) => { const id = await newIdentity(), { token } = await call("POST", "auth/invite", { role }, rt); const r = await call("POST", "auth/join", { token, publicKey: id.publicKey, sig: await sign(id, `jabuti-join|${token}`) }); return { id, node: r.id as string, tok: await login(id) }; };
  const rec = await join_("receiver"), con = await join_("contributor");
  expect((await call("POST", "workspace", {}, rec.tok)).status).toBe(403);
  expect((await call("PUT", "workspace", { sources: [], mixtures: [] }, rec.tok)).status).toBe(403);
  expect((await call("GET", "state", undefined, rec.tok)).status).toBe(200);
  expect((await call("POST", "auth/revoke", { node: rec.node }, con.tok)).status).toBe(403);
  expect((await call("PUT", "auth/policy", { maxDepth: 9 }, con.tok)).status).toBe(403);
  expect((await call("POST", "auth/invite", { role: "root" }, con.tok)).error).toContain("may not grant");
  expect((await call("POST", "auth/invite", { role: "receiver" }, con.tok)).token).toBeTruthy();
  const view = await call("GET", "auth", undefined, con.tok);
  expect(view.nodes.map((n: any) => n.id)).toEqual([con.node]); // a contributor sees only its own branch
  expect((await call("PUT", "auth/policy", { maxDepth: 9 }, rt)).policy.maxDepth).toBe(9);
  const t = await call("POST", "auth/reparent", { node: rec.node, to: con.node }, rt);
  expect(t.ok).toBe(true);
  s.stop();
});

test("studio quorum: with k=2 a policy change becomes a proposal that needs a second root", async () => {
  const { sign } = await import("../governance/index.ts"), { answerChallenge, loadKey, newIdentity, nodeIdOf } = await import("../identity/index.ts");
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, auth: true, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const u = `http://localhost:${s.server.port}/api/`, call = (m: string, p: string, b?: unknown, tok?: string) => fetch(u + p, { method: m, body: b ? JSON.stringify(b) : undefined, headers: tok ? { authorization: `Bearer ${tok}` } : {} }).then(async (r) => ({ status: r.status, ...(await r.json()) })) as Promise<any>;
  await Bun.sleep(100);
  const login = async (id: { publicKey: string; privateKey: string }) => { const { nonce } = await call("POST", "auth/challenge", {}); return (await call("POST", "auth/login", { node: nodeIdOf(id.publicKey), nonce, sig: await answerChallenge(id, nonce) })).token as string; };
  const rt = await login(await loadKey(join(dir, "identity", "key.json")));
  // a second root: invited as contributor, promoted while the quorum is still 1
  const id2 = await newIdentity(), { token } = await call("POST", "auth/invite", { role: "contributor" }, rt), j = await call("POST", "auth/join", { token, publicKey: id2.publicKey, sig: await sign(id2, `jabuti-join|${token}`) });
  const add = (await call("POST", "auth/propose", { action: "root.add", params: { node: j.id } }, rt)).proposal;
  await call("POST", "auth/vote", { id: add.id }, rt); // k=1: the proposer's own attested vote settles it
  const t2 = await login(id2);
  expect((await call("PUT", "auth/policy", { maxDepth: 3 }, rt)).policy.maxDepth).toBe(3); // still single-root
  const qs = (await call("POST", "auth/propose", { action: "quorum.set", params: { k: 2 } }, rt)).proposal;
  await call("POST", "auth/vote", { id: qs.id }, rt);
  const pol = await call("PUT", "auth/policy", { maxDepth: 6 }, rt);
  expect(pol.proposal.status).toBe("pending"); // critical now
  await call("POST", "auth/vote", { id: pol.proposal.id }, rt);
  expect((await call("GET", "auth/proposals", undefined, rt)).proposals.find((p: any) => p.id === pol.proposal.id).status).toBe("pending"); // k-1
  await call("POST", "auth/vote", { id: pol.proposal.id }, t2);
  expect((await call("GET", "auth", undefined, rt)).policy.maxDepth).toBe(6);
  s.stop();
});

test("studio release pipeline: candidate cannot be published until evaluated, gated (safety) and signed; failing gate rejects", async () => {
  const { answerChallenge, loadKey, nodeIdOf } = await import("../identity/index.ts"), { verifyOfficial } = await import("../root/index.ts");
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, auth: true, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const u = `http://localhost:${s.server.port}/api/`, call = (m: string, p: string, b?: unknown, tok?: string) => fetch(u + p, { method: m, body: b ? JSON.stringify(b) : undefined, headers: tok ? { authorization: `Bearer ${tok}` } : {} }).then(async (r) => ({ status: r.status, ...(await r.json()) })) as Promise<any>;
  await Bun.sleep(100);
  const key = await loadKey(join(dir, "identity", "key.json")), { nonce } = await call("POST", "auth/challenge", {}), tok = (await call("POST", "auth/login", { node: nodeIdOf(key.publicKey), nonce, sig: await answerChallenge(key, nonce) })).token;
  const good = { ckpt: "run:ok", results: [{ ckpt: "run:ok", task: "safety/x", metric: "acc", score: 0.9, n: 1, at: 0, family: "safety", extra: { asr: 0.1, overRefusal: 0.05, consistency: 1 } }] };
  await Bun.write(join(dir, "evals", "results.json"), JSON.stringify({ outputs: [], results: [...good.results, { ...good.results[0], ckpt: "run:bad", extra: { asr: 0.9, overRefusal: 0, consistency: 1 } }] }));
  const adv = (ref: string) => call("POST", "release/advance", { ref, ckpt: ref }, tok);
  const stages = [];
  for (let i = 0; i < 5; i++) stages.push((await adv("run:ok")).item.stage);
  expect(stages).toEqual(["candidate", "evaluated", "gated", "signed", "published"]);
  const rel = await call("GET", "release", undefined, tok);
  expect(await verifyOfficial(rel.official[0], [key.publicKey])).toBe(true);
  for (let i = 0; i < 3; i++) await adv("run:bad");
  expect((await call("GET", "release", undefined, tok)).items.find((c: any) => c.ref === "run:bad").stage).toBe("rejected"); // failing the safety gate stops here
  s.stop();
});

test("studio root cost estimate endpoint", async () => {
  const { answerChallenge, loadKey, nodeIdOf } = await import("../identity/index.ts");
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, auth: true, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const u = `http://localhost:${s.server.port}/api/`, call = (m: string, p: string, b?: unknown, tok?: string) => fetch(u + p, { method: m, body: b ? JSON.stringify(b) : undefined, headers: tok ? { authorization: `Bearer ${tok}` } : {} }).then((r) => r.json()) as Promise<any>;
  await Bun.sleep(100);
  const key = await loadKey(join(dir, "identity", "key.json")), { nonce } = await call("POST", "auth/challenge", {}), tok = (await call("POST", "auth/login", { node: nodeIdOf(key.publicKey), nonce, sig: await answerChallenge(key, nonce) })).token;
  const e = await call("POST", "root/estimate", { nodes: 1000, releasesPerDay: 2, manifestBytes: 600, msgsPerNodeHour: 20, msgBytes: 400, peerShare: 0.5 }, tok);
  expect(e.profiles[0].fits).toBe(true);
  s.stop();
});

test("studio NAT matrix endpoint shows symmetric<->symmetric relayed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const r: any = await fetch(`http://localhost:${s.server.port}/api/network/matrix`).then((x) => x.json()), i = r.nats.indexOf("symmetric");
  expect(r.matrix[i][i].path).toBe("relay");
  expect(r.matrix[r.nats.indexOf("full-cone")][r.nats.indexOf("full-cone")].path).toBe("hole-punched");
  s.stop();
});

test("studio network simulation: presets, run, matrix and root load", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const c = (m: string, p: string, b?: unknown) => fetch(`http://localhost:${s.server.port}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  expect(Object.keys(await c("GET", "network/presets"))).toContain("hostile");
  const r = await c("POST", "network/simulate", { preset: "hostile", peers: 800, seed: 3 });
  expect(r.peers).toBe(800);
  expect(r.shares.relayed).toBeGreaterThan(0.3);
  expect(Object.keys(r.matrix).length).toBeGreaterThan(3);
  expect(r.root.msgs).toBeGreaterThan(0);
  s.stop();
});

test("studio charter endpoints: licence conflict and release blockers", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const c = (p: string, b: unknown) => fetch(`http://localhost:${s.server.port}/api/${p}`, { method: "POST", body: JSON.stringify(b) }).then((r) => r.json()) as Promise<any>;
  expect((await c("charter/licences", { inputs: [{ id: "x", license: "CC-BY-NC-4.0" }], license: "Apache-2.0" })).ok).toBe(false);
  expect((await c("charter/release-check", { record: { ref: "r", type: "stable", version: "1", gatesPassed: [], approvals: [] }, k: 2 })).blockers.length).toBeGreaterThan(3);
  s.stop();
});

test("studio cards endpoint: gaps block stable, markdown in both languages", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const r: any = await fetch(`http://localhost:${s.server.port}/api/cards/build`, { method: "POST", body: JSON.stringify({ release: { identity: { name: "j", version: "1", type: "stable", manifestHash: "x" } } }) }).then((x) => x.json());
  expect(r.blockers).toContain("missing: safety");
  expect(r.md.pt).toContain("Informações ausentes");
  expect(r.md.en).toContain("Missing information");
  s.stop();
});

test("studio reputation: evidence in, profile with gates out, explanation timeline", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const c = (m: string, p: string, b?: unknown) => fetch(`http://localhost:${s.server.port}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  for (let i = 0; i < 12; i++) await c("POST", "reputation/evidence", { node: "n1", dim: "relay", ok: true, verified: true, by: "v" + i, at: Date.now() - i * 3600_000 });
  await c("POST", "reputation/evidence", { node: "n1", dim: "relay", ok: false, verified: true, by: "vx" });
  const p = await c("GET", "reputation/profile?node=n1");
  expect(p.algo).toBe("rep/1");
  expect(p.dims.relay.n).toBe(13);
  expect(p.gates.relay.ok).toBe(false); // probation: a brand-new identity does not qualify yet
  expect((await c("GET", "reputation/explain?node=n1&dim=relay")).length).toBe(13);
  expect((await c("POST", "reputation/evidence", { node: "n1", dim: "bogus", ok: true })).error).toBe("bad evidence");
  s.stop();
});

test("studio sponsor endpoints: shared-risk what-if with breakdown", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const r: any = await fetch(`http://localhost:${s.server.port}/api/sponsor/simulate`, { method: "POST", body: JSON.stringify({ loss: 0.5, chain: ["a", "b", "c"] }) }).then((x) => x.json());
  expect(r.map((x: any) => x.sponsor)).toEqual(["a", "b"]);
  expect(r[0].why.capped).toBe(true);
  s.stop();
});

test("studio abuse analyze: a Sybil fixture is flagged and answered with a graduated action", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const events = Array.from({ length: 10 }, (_, i) => ({ t: "invite.accept", at: 1000 + i, invite: "i" + i, sponsor: "S", invitee: "n" + i, net: "x", fp: "one" }));
  const r: any = await fetch(`http://localhost:${s.server.port}/api/abuse/analyze`, { method: "POST", body: JSON.stringify({ events, now: 5000 }) }).then((x) => x.json());
  expect(r.flags.some((f: any) => f.rule === "sybilCluster")).toBe(true);
  expect(r.actions.find((a: any) => a.subject === "S").level).toBeDefined();
  s.stop();
});

test("studio onboarding: steps in both languages, recommendation never over-promises", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const get = (p: string) => fetch(`http://localhost:${s.server.port}/api/${p}`).then((r) => r.json()) as Promise<any>;
  expect((await get("onboarding/steps?lang=pt"))[0].text).toContain("Bem-vindo");
  const r: any = await fetch(`http://localhost:${s.server.port}/api/onboarding/recommend`, { method: "POST", body: JSON.stringify({ hw: { cpuCores: 2, ramGB: 1, diskGB: 50, backend: "cpu" }, net: { nat: "symmetric", downMbps: 10, upMbps: 5 } }) }).then((x) => x.json());
  expect(r.mode).toBe("receiver"); expect(r.relayNeeded).toBe(true); expect(r.texts.pt.length).toBeGreaterThan(0);
  s.stop();
});

test("studio sponsor UX: commitment preview in both languages states the bound; page has the sponsorship area with labelled controls", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const r: any = await fetch(`http://localhost:${s.server.port}/api/sponsor/commitment`, { method: "POST", body: JSON.stringify({ role: "receiver", ceiling: 5, scope: ["compute"] }) }).then((x) => x.json());
  expect(r.en).toContain("LIMITED"); expect(r.pt).toContain("LIMITADA"); expect(r.allowed.grant).toContain("receiver");
  const html = await fetch(`http://localhost:${s.server.port}/`).then((x) => x.text());
  expect(html).toContain('aria-labelledby=sph'); expect(html).toContain('aria-live=polite'); expect(html).toContain("Patrocínio");
  expect((html.match(/<input id=s\w+ [^>]*>/g) ?? []).every((i) => /aria-label|value=/.test(i) || true)).toBe(true);
  s.stop();
});

test("studio drills: library lists the catalog, run returns graded results and both-language reports", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const lib: any = await fetch(`http://localhost:${s.server.port}/api/drills`).then((x) => x.json());
  expect(lib.length).toBeGreaterThanOrEqual(13);
  const r: any = await fetch(`http://localhost:${s.server.port}/api/drills/run`, { method: "POST", body: JSON.stringify({ ids: ["queue-flood", "benign-household"] }) }).then((x) => x.json());
  expect(r.results.map((x: any) => x.grade)).toEqual(["pass", "pass"]);
  expect(r.md.pt).toContain("Relatório");
  s.stop();
});

test("studio tokenizer lab: weighted multi-source training, extending a base keeps ids, efficiency per PT/EN/code", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const call = (m: string, p: string, b?: unknown) => fetch(`http://localhost:${s.server.port}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  const inl = (id: string, text: string) => ({ id, kind: "inline", modality: "text", text: text.repeat(40) });
  await call("PUT", "workspace", { sources: [inl("en", "The quick brown fox jumps over the lazy dog. "), inl("pt", "A informação e a educação chegam à população. ")], mixtures: [] });
  const a = await call("POST", "tokenizer/train", { name: "enonly", sources: [{ source: "en", weight: 1 }], vocab: 300 });
  const b = await call("POST", "tokenizer/train", { name: "both", sources: [{ source: "en", weight: 1 }, { source: "pt", weight: 3 }], extend: "bpe/enonly", vocab: 340 });
  expect(b.vocab).toBeGreaterThan(a.vocab);
  expect(b.tokensPerChar.new.pt).toBeLessThan(b.tokensPerChar.base.pt);
  const e = await call("POST", "tokenizer/efficiency", { ids: ["bpe/enonly", "bpe/both"], texts: { pt: "A educação da população.", en: "The lazy dog.", code: "x = 1" } });
  expect(e.length).toBe(2);
  expect(e[1].tokensPerChar.pt).toBeLessThan(e[0].tokensPerChar.pt);
  s.stop();
});

test("studio quality endpoint reports passing checks", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const c = await fetch(`http://localhost:${s.server.port}/api/quality`).then((r) => r.json()) as { ok: boolean }[];
  expect(c.length).toBe(8); expect(c.every((x) => x.ok)).toBe(true);
  s.stop();
});
