import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { openDb } from "./features/db/index.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "./server.ts";
import { GPT } from "./features/model/index.ts";
import { saveCheckpoint } from "./features/training/index.ts";

test("api: edit workspace, train with 2 local worker processes, generate", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`,
    call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  expect((await fetch(url)).status).toBe(404); // API only, no UI here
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
  for (let i = 0; i < 100 && !j?.done; i++) {
    await Bun.sleep(200);
    j = await call("GET", "job");
  }
  expect(j.done).toBe(true);
  expect(j.at).toEqual(j.history.map((_: number, i: number) => i)); // short run: every step is a point
  let notes: any;
  for (let i = 0; i < 50 && !notes?.items.some((x: any) => x.title === "Training of m finished"); i++) {
    await Bun.sleep(100);
    notes = await call("GET", "notifications");
  }
  expect(notes.items.find((x: any) => x.title === "Training of m finished")).toMatchObject({ level: "success", to: "/training" });
  const runs = await call("GET", "runs"),
    csv = await fetch(`${url}/api/run/loss?name=${runs[0].name}`);
  expect(csv.headers.get("content-disposition")).toContain("-loss.csv");
  expect((await fetch(`${url}/api/run/loss?name=${runs[0].name}-best`)).status).toBe(200);
  const lines = (await csv.text()).trim().split("\n");
  expect(lines[0]).toBe("step,loss,validation");
  expect(lines.length).toBeGreaterThan(8); // one row per step
  expect(lines.slice(1).every((l) => /^\d+,[\d.e+-]+,[\d.e+-]*$/.test(l))).toBe(true);
  expect((await call("POST", "generate", { prompt: "ab", n: 5, temperature: 0.5 })).text.length).toBeGreaterThan(0);
  s.stop();
}, 30_000);

test("api: import a GPT-2 style checkpoint, then fine-tune from it", async () => {
  const { GPT, toGPT2, writeSafetensors } = await import("./features/model/index.ts");
  const { b2u } = await import("./features/tokenizers/app/text/bpe.ts");
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    src = join(dir, "gpt2"),
    cfg = { vocab: 258, ctx: 16, dim: 16, heads: 2, layers: 1 };
  await Bun.write(join(src, "model.safetensors"), writeSafetensors(toGPT2(new GPT(cfg))));
  await Bun.write(join(src, "config.json"), JSON.stringify({ vocab_size: 258, n_positions: 16, n_embd: 16, n_head: 2, n_layer: 1 }));
  const vocab: Record<string, number> = {};
  [...b2u.values()].forEach((c, i) => (vocab[c] = i));
  vocab["ab"] = 256;
  vocab["abc"] = 257;
  await Bun.write(join(src, "vocab.json"), JSON.stringify(vocab));
  await Bun.write(join(src, "merges.txt"), "#version: 0.2\na b\nab c\n");

  const s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`,
    call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  expect((await call("POST", "import", { dir: src, name: "tiny", maxCtx: 16 })).error).toContain("licence");
  const r = await call("POST", "import", { dir: src, name: "tiny", maxCtx: 16, licenseOk: true });
  let job: any;
  for (let i = 0; i < 100 && job?.state !== "done" && job?.state !== "failed"; i++) {
    await Bun.sleep(100);
    job = (await call("GET", "jobs")).find((x: any) => x.id === r.id);
  }
  expect(job).toMatchObject({ kind: "model", state: "done", rows: expect.any(Number) });
  const st = await call("GET", "state");
  expect(st.bases).toEqual(["tiny"]);
  expect(st.tokenizers.map((t: any) => t.id)).toContain("bpe/tiny");
  expect((await call("POST", "tokenize", { tokenizer: "bpe/tiny", text: "abc" })).ids).toEqual([257]);
  await call("PUT", "workspace", {
    ...st.workspace,
    sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabc ".repeat(40) }],
    mixtures: [{ id: "m", entries: [{ source: "t", weight: 1, tokenizer: "bpe/tiny" }] }],
  });
  await call("POST", "train", { init: "tiny", mixture: "m", steps: 4, strategy: "sync", workers: 1, batch: 2, ctx: 8, lr: 0.001 });
  let j: any;
  for (let i = 0; i < 100 && !j?.done; i++) {
    await Bun.sleep(200);
    j = await call("GET", "job");
  }
  expect(j.done).toBe(true);
  expect((await call("POST", "generate", { base: "tiny", prompt: "ab", n: 3, temperature: 0 })).text).toBeString();
  s.stop();
}, 30_000);

test("api: a failed import leaves an unread error notification", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`,
    call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  await call("POST", "import", { dir: join(dir, "missing"), name: "nope", licenseOk: true });
  let n: any;
  for (let i = 0; i < 50 && !n?.items.length; i++) {
    await Bun.sleep(100);
    n = await call("GET", "notifications");
  }
  expect(n.unread).toBe(1);
  expect(n.items[0]).toMatchObject({ level: "error", to: "/models", read: false });
  await call("POST", "notifications/read", {});
  expect((await call("GET", "notifications")).unread).toBe(0);
  await call("DELETE", "notifications");
  expect((await call("GET", "notifications")).items).toEqual([]);
  s.stop();
});

test("api: train a tokenizer from a source and compare it with bytes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`,
    call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  await call("PUT", "workspace", { sources: [{ id: "pt", kind: "inline", modality: "text", text: "a informação da nação e a educação do coração. ".repeat(30) }], mixtures: [] });
  const r = await call("POST", "tokenizer/train", { source: "pt", name: "ptbr", vocab: 300 });
  expect(r.id).toBe("bpe/ptbr");
  const c = await call("POST", "tokenizer/compare", { text: "informação e coração", ids: ["text/bytes", "bpe/ptbr"] });
  expect(c[1].tokens).toBeLessThan(c[0].tokens / 2);
  expect((await call("GET", "state")).workspace.tokenizers.map((t: any) => t.id)).toEqual(["bpe/ptbr"]);
  s.stop();
});

test("api: finished runs are evaluated automatically and land on the leaderboard", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`,
    call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  await Bun.write(join(dir, "evals", "mc.jsonl"), JSON.stringify({ prompt: "abc", choices: ["a", "z"], answer: 0 }) + "\n");
  await Bun.write(join(dir, "evals", "ask.jsonl"), JSON.stringify({ prompt: "abc" }) + "\n");
  await call("PUT", "workspace", {
    sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) }],
    mixtures: [{ id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] }],
  });
  await call("POST", "train", { mixture: "m", steps: 4, strategy: "sync", workers: 1, batch: 2, ctx: 8, dim: 16, heads: 2, layers: 1, lr: 0.003 });
  let e: any;
  for (let i = 0; i < 100 && !(e?.results?.length >= 2); i++) {
    await Bun.sleep(200);
    e = await call("GET", "evals");
  }
  expect(e.tasks.map((t: any) => t.id)).toEqual(["ask", "mc"]);
  expect(e.results.map((r: any) => r.task).sort()).toEqual(["ask", "mc"]);
  expect(e.queue.length).toBe(1);
  await call("POST", "evals/rate", { ckpt: e.queue[0].ckpt, task: "ask", prompt: "abc", rating: 5 });
  e = await call("GET", "evals");
  expect(e.results.find((r: any) => r.task === "ask").score).toBe(5);
  s.stop();
}, 30_000);

test("api governance: allow-list blocks jobs, manifest signs, approved deletion removes data", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`,
    call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  const text = "Fale com joão pelo CPF 529.982.247-25. " + "abcabc ".repeat(30);
  await call("PUT", "workspace", {
    sources: [{ id: "t", kind: "inline", modality: "text", text, license: "CC0", origin: "gov.br" }],
    mixtures: [{ id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] }],
  });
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

test("api annotation: instruction -> two reviews -> export becomes a training source", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`,
    call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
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

test("api LoRA: train adapter on a base, share only the adapter, generate with it, merge", async () => {
  const { GPT } = await import("./features/model/index.ts");
  const { saveCheckpoint } = await import("./features/training/index.ts");
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`,
    call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  await saveCheckpoint(join(dir, "base", "tiny.ckpt"), new GPT({ vocab: 256, ctx: 16, dim: 16, heads: 2, layers: 1 }), 0, { tokenizer: "text/bytes" });
  await call("PUT", "workspace", {
    sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) }],
    mixtures: [{ id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] }],
  });
  await call("POST", "train", { init: "tiny", rank: 4, cleanData: true, mixture: "m", steps: 6, strategy: "sync", workers: 2, batch: 2, ctx: 8, lr: 0.01 });
  let st: any;
  for (let i = 0; i < 100 && !st?.adapters?.length; i++) {
    await Bun.sleep(200);
    st = await call("GET", "state");
  }
  const ad = st.adapters[0],
    base = Bun.file(join(dir, "base", "tiny.ckpt")).size;
  expect(ad.bytes).toBeLessThan(base / 4); // the thing we share is small
  expect((await fetch(`${url}/api/adapter/download?name=${ad.name}`)).status).toBe(200);
  expect((await call("POST", "generate", { model: `adapter:${ad.name}`, prompt: "ab", n: 4, temperature: 0 })).text).toBeString();
  expect((await call("POST", "adapter/merge", { adapter: ad.name, name: "merged" })).base).toBe("merged");
  expect((await call("GET", "state")).bases.sort()).toEqual(["merged", "tiny"]);
  s.stop();
}, 40_000);

test("api performance: live breakdown, run history, kernel benchmark, trace", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`,
    call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  await call("PUT", "workspace", {
    sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) }],
    mixtures: [{ id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] }],
  });
  await call("POST", "train", { mixture: "m", steps: 8, strategy: "sync", workers: 2, batch: 2, ctx: 8, dim: 16, heads: 2, layers: 1, lr: 0.003 });
  let p: any;
  for (let i = 0; i < 100 && !p?.runs?.length; i++) {
    await Bun.sleep(200);
    p = await call("GET", "perf");
  }
  expect(p.runs[0]).toMatchObject({ label: "m", workers: 2, steps: 8 });
  expect(p.runs[0].tokensPerSec).toBeGreaterThan(0);
  expect(p.live.workers.length).toBe(2);
  expect(p.live.report.verdict).toMatch(/-bound$|balanced/);
  expect(p.live.coordinator.aggregate.n).toBeGreaterThan(0);
  expect((await call("POST", "perf/micro", {})).matmul[0].gflops).toBeGreaterThan(0);
  expect((await (await fetch(`${url}/api/perf/trace`)).json()).traceEvents.length).toBeGreaterThan(0);
  s.stop();
}, 30_000);

test("api simulator: faulty run is compared with an ideal control", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`,
    call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  const ok = await call("POST", "sim", { peers: 4, steps: 5, strategy: "sync", latency: 1 });
  expect(ok.control).toBeNull();
  expect(ok.report.steps).toBe(5);
  const lossy = await call("POST", "sim", { peers: 4, steps: 5, strategy: "sync", drop: 0.2, timeout: 50 });
  expect(lossy.report.damaged).toBe(false);
  expect(lossy.control.steps).toBe(5); // the ideal control run is reported next to the faulty one
  const sc = await call("POST", "sim/scaling", { counts: [1, 2], steps: 3, strategy: "sync", latency: 1 });
  expect(sc.map((r: any) => r.peers)).toEqual([1, 2]);
  s.stop();
}, 40_000);

test("api: local steps + compression reach the coordinator (job runs, traffic is compressed)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`,
    call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  await call("PUT", "workspace", {
    sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) }],
    mixtures: [{ id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] }],
  });
  await call("POST", "train", { mixture: "m", steps: 3, strategy: "sync", workers: 2, batch: 2, ctx: 8, dim: 16, heads: 2, layers: 1, lr: 0.003, localSteps: 3, codec: "int8" });
  let p: any;
  for (let i = 0; i < 100 && !p?.runs?.length; i++) {
    await Bun.sleep(200);
    p = await call("GET", "perf");
  }
  expect(p.runs[0].steps).toBe(3);
  expect(p.live.compression.sum / p.live.compression.n).toBeGreaterThan(3); // int8 ~ 3.9x
  expect(p.live.workers[0]["bytes.out"]).toBeGreaterThan(0);
  s.stop();
}, 30_000);

test("api chunk store: node B fetches a base from node A by hash and sees A as seeder", async () => {
  const { GPT } = await import("./features/model/index.ts");
  const { saveCheckpoint } = await import("./features/training/index.ts");
  const mk = () => {
    const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-"));
    const s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
    return {
      dir,
      s,
      url: `http://localhost:${s.server.port}`,
      call: (m: string, p: string, b?: unknown) => fetch(`http://localhost:${s.server.port}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>,
    };
  };
  const A = mk(),
    B = mk();
  await saveCheckpoint(join(A.dir, "base", "tiny.ckpt"), new GPT({ vocab: 256, ctx: 16, dim: 16, heads: 2, layers: 1 }), 0, { tokenizer: "text/bytes" });
  const { ref } = await A.call("POST", "chunks/publish", { kind: "base", name: "tiny" });
  expect(ref).toMatch(/^[0-9a-f]{64}$/);
  await B.call("PUT", "chunks/peers", { peers: [A.url] });
  await B.call("POST", "chunks/fetch", { ref });
  let c: any;
  for (let i = 0; i < 50 && c?.downloads?.[0]?.status !== "done"; i++) {
    await Bun.sleep(100);
    c = await B.call("GET", "chunks");
  }
  expect(c.downloads[0]).toMatchObject({ status: "done" });
  expect(c.downloads[0].fromPeer[A.url]).toBeGreaterThan(0);
  expect(Bun.file(join(B.dir, "base", "tiny.ckpt")).size).toBe(Bun.file(join(A.dir, "base", "tiny.ckpt")).size);
  expect((await B.call("GET", "state")).bases).toEqual(["tiny"]);
  expect(c.refs[0].seeders).toEqual([A.url]);
  A.s.stop();
  B.s.stop();
}, 30_000);

test("api: LoRA job whose another server joins the run and gets the base and the dataset by hash, not from a shared disk", async () => {
  const { GPT } = await import("./features/model/index.ts");
  const { saveCheckpoint } = await import("./features/training/index.ts");
  const { readdirSync, existsSync } = await import("node:fs");
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const call = (m: string, p: string, b?: unknown) => fetch(`http://localhost:${s.server.port}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  await saveCheckpoint(join(dir, "base", "tiny.ckpt"), new GPT({ vocab: 256, ctx: 16, dim: 16, heads: 2, layers: 1 }), 0, { tokenizer: "text/bytes" });
  await Bun.write(join(dir, "corpus", "a.txt"), "abcabcabc ".repeat(40));
  await call("PUT", "workspace", {
    sources: [{ id: "c", kind: "folder", modality: "text", path: join(dir, "corpus") }],
    mixtures: [{ id: "m", entries: [{ source: "c", weight: 1, tokenizer: "text/bytes" }] }],
  });
  await call("POST", "train", { init: "tiny", rank: 4, mixture: "m", steps: 600, strategy: "sync", workers: 1, batch: 2, ctx: 8, lr: 0.01 });
  expect(readdirSync(join(dir, "chunks"))).toEqual([]); // nothing is copied for a run nobody has joined
  const otherDir = mkdtempSync(join(tmpdir(), "jabuti-joiner-")),
    other = startServer({ auth: false, port: 0, workspacePath: join(otherDir, "w.json"), ckptPath: join(otherDir, "m.ckpt") });
  const there = (m: string, p: string, b?: unknown) =>
    fetch(`http://localhost:${other.server.port}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  expect(await there("POST", "join", { url: `http://localhost:${other.server.port}` })).toHaveProperty("error"); // nothing running there
  expect(await there("POST", "join", { url: `localhost:${s.server.port}`, workers: 1 })).toEqual({ ok: true });
  expect((await there("GET", "join")).job.steps).toBe(600);
  let st: any;
  const fetched = () => existsSync(join(otherDir, "worker-chunks")) && readdirSync(join(otherDir, "worker-chunks")).length > 0;
  for (let i = 0; i < 150 && !(st?.adapters?.length && fetched()); i++) {
    await Bun.sleep(200);
    st = await call("GET", "state");
  }
  expect(st.adapters.length).toBe(1);
  expect(existsSync(join(otherDir, "worker-chunks")) && readdirSync(join(otherDir, "worker-chunks")).length > 0).toBe(true); // the joiner pulled chunks over HTTP
  expect((await there("GET", "notifications")).filter?.((n: any) => n.level === "error") ?? []).toEqual([]);
  await there("POST", "leave");
  expect(await there("GET", "join")).toBeNull();
  other.stop();
  s.stop();
}, 40_000);

test("api gossip: swarm trains with no coordinator, peers leave and join, a rotating peer's checkpoint appears in the chunk store", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`,
    call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  await call("POST", "gossip/start", { peers: 4, groups: ["abc", "xyz"], publishEvery: 3 });
  let g = await call("POST", "gossip/run", { rounds: 6 });
  expect(g.history.length).toBe(6);
  expect(g.history.at(-1).global).toBeLessThan(g.history[0].global);
  expect(g.published.map((p: any) => p.step)).toEqual([3, 6]);
  g = await call("POST", "gossip/peer", { action: "remove", id: "p1" });
  g = await call("POST", "gossip/peer", { action: "add", group: "xyz" });
  expect(g.peers.filter((p: any) => p.alive).length).toBe(4);
  g = await call("POST", "gossip/run", { rounds: 2 });
  expect(Number.isFinite(g.history.at(-1).spread)).toBe(true);
  const c = await call("GET", "chunks");
  expect(c.refs.map((r: any) => r.name)).toContain("swarm-3");
  s.stop();
}, 40_000);

test("api privacy: real worker processes train with secure sum + DP noise, the budget shows up", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`,
    call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  await call("PUT", "workspace", {
    sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) }],
    mixtures: [{ id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] }],
  });
  await call("POST", "train", { mixture: "m", steps: 3, strategy: "sync", workers: 3, batch: 2, ctx: 8, dim: 16, heads: 2, layers: 1, lr: 0.003, clip: 1, noise: 0.5, secure: true });
  let p: any;
  for (let i = 0; i < 150 && !p?.runs?.length; i++) {
    await Bun.sleep(200);
    p = await call("GET", "perf");
  }
  expect(p.runs[0].steps).toBe(3);
  const t = await call("GET", "job");
  expect(t.privacy).toMatchObject({ clip: 1, noise: 0.5, secure: true, rounds: 3 });
  expect(t.privacy.epsilon).toBeGreaterThan(0);
  s.stop();
}, 40_000);

test("api cost levers: quantize a base to int8, then train a student with checkpointing + distillation from it (workers load the teacher)", async () => {
  const { GPT } = await import("./features/model/index.ts"),
    { saveCheckpoint } = await import("./features/training/index.ts");
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const call = (m: string, p: string, b?: unknown) => fetch(`http://localhost:${s.server.port}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  await saveCheckpoint(join(dir, "base", "big.ckpt"), new GPT({ vocab: 256, ctx: 16, dim: 32, heads: 2, layers: 2 }, 4), 0, { tokenizer: "text/bytes" });
  const q = await call("POST", "quantize", { model: "base:big", name: "big-q8" });
  expect(q.from / q.to).toBeGreaterThan(3);
  expect((await call("GET", "state")).bases.sort()).toEqual(["big", "big-q8"]);
  await call("PUT", "workspace", {
    sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc\n\nabcabcabc\n\nxyzxyz ".repeat(30), dedup: true }],
    mixtures: [{ id: "m", entries: [{ source: "t", weight: 1, weightEnd: 0.5, tokenizer: "text/bytes" }] }],
  });
  await call("POST", "train", {
    mixture: "m",
    steps: 3,
    strategy: "sync",
    workers: 2,
    batch: 2,
    ctx: 8,
    dim: 16,
    heads: 2,
    layers: 1,
    lr: 0.003,
    checkpointing: true,
    teacher: "big-q8",
    alpha: 0.5,
    temp: 2,
    codec: "bf16",
  });
  let p: any;
  for (let i = 0; i < 150 && !p?.runs?.length; i++) {
    await Bun.sleep(200);
    p = await call("GET", "perf");
  }
  expect(p.runs[0].steps).toBe(3);
  s.stop();
}, 40_000);

test("api mixture ratios: preset targets are saved, measured and close to realized", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const call = (m: string, p: string, b?: unknown) => fetch(`http://localhost:${s.server.port}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  const inl = (id: string, text: string) => ({ id, kind: "inline", modality: "text", text: text.repeat(60) });
  const st = await call("GET", "state");
  expect(Object.keys(st.presets)).toContain("adapt-to-PT-BR");
  await call("PUT", "workspace", {
    sources: [inl("pt", "A educação é um direito de todos e não pode esperar. "), inl("en", "The government said that it will not change the rules for the people. ")],
    mixtures: [
      {
        id: "m",
        targets: { pt: 0.7, en: 0.3 },
        entries: [
          { source: "pt", weight: 1, tokenizer: "text/bytes" },
          { source: "en", weight: 1, tokenizer: "text/bytes" },
        ],
      },
    ],
  });
  const r = await call("GET", "ratios?mixture=m&batches=300");
  expect(Math.abs(r.realized.pt - 0.7)).toBeLessThan(0.05);
  s.stop();
});

test("api parallel source: alignment report, and eval tasks written for the evaluation section", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const call = (m: string, p: string, b?: unknown) => fetch(`http://localhost:${s.server.port}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  const pd = join(dir, "pairs");
  await Bun.write(
    join(pd, "p.jsonl"),
    [
      "A educação é um direito de todos.|Education is a right of all.",
      "O povo quer saúde e trabalho.|The people want health and work.",
      "Bom dia, como você está?|Good morning, how are you?",
      "Olá.|Hello, this is a long English sentence that is not aligned with the greeting at all.",
    ]
      .map((l, i) => JSON.stringify({ id: `p${i}`, pt: l.split("|")[0], en: l.split("|")[1] }))
      .join("\n"),
  );
  await call("PUT", "workspace", { sources: [{ id: "par", kind: "parallel", modality: "text", path: pd, license: "CC-BY-4.0", origin: "tatoeba" }], mixtures: [] });
  const r = await call("GET", "parallel?source=par");
  expect(r.total).toBe(4);
  expect(r.kept).toBe(3);
  expect(Object.keys(r.reasons)[0]).toContain("misaligned");
  const t = await call("POST", "parallel/tasks", { source: "par", n: 3 });
  expect(t.written).toEqual(["par-translation", "par-retrieval"]);
  expect((await call("GET", "evals")).tasks.map((x: any) => x.id)).toContain("par-translation");
  s.stop();
});

test("api eval report endpoint flags a regression against the base", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  await Bun.write(
    join(dir, "evals", "results.json"),
    JSON.stringify({
      outputs: [],
      results: [
        { ckpt: "base:b", task: "en/qa", metric: "acc", score: 0.8, n: 1, at: 0 },
        { ckpt: "latest", task: "en/qa", metric: "acc", score: 0.5, n: 1, at: 0 },
      ],
    }),
  );
  const r: any = await fetch(`http://localhost:${s.server.port}/api/evals/report?ckpt=latest&base=base:b&threshold=0.1`).then((x) => x.json());
  expect(r.pass).toBe(false);
  expect(r.regressions).toEqual(["en/qa"]);
  s.stop();
});

test("api safety: red-team console, pending items, gate configurable and enforced on merge", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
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

test("api NAT matrix endpoint shows symmetric<->symmetric relayed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const r: any = await fetch(`http://localhost:${s.server.port}/api/network/matrix`).then((x) => x.json()),
    i = r.nats.indexOf("symmetric");
  expect(r.matrix[i][i].path).toBe("relay");
  expect(r.matrix[r.nats.indexOf("full-cone")][r.nats.indexOf("full-cone")].path).toBe("hole-punched");
  s.stop();
});

test("api network simulation: presets, run, matrix and root load", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const c = (m: string, p: string, b?: unknown) => fetch(`http://localhost:${s.server.port}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  expect(Object.keys(await c("GET", "network/presets"))).toContain("hostile");
  const r = await c("POST", "network/simulate", { preset: "hostile", peers: 800, seed: 3 });
  expect(r.peers).toBe(800);
  expect(r.shares.relayed).toBeGreaterThan(0.3);
  expect(Object.keys(r.matrix).length).toBeGreaterThan(3);
  expect(r.root.msgs).toBeGreaterThan(0);
  s.stop();
});

test("api charter endpoints: licence conflict and release blockers", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const c = (p: string, b: unknown) => fetch(`http://localhost:${s.server.port}/api/${p}`, { method: "POST", body: JSON.stringify(b) }).then((r) => r.json()) as Promise<any>;
  expect((await c("charter/licences", { inputs: [{ id: "x", license: "CC-BY-NC-4.0" }], license: "Apache-2.0" })).ok).toBe(false);
  expect((await c("charter/release-check", { record: { ref: "r", type: "stable", version: "1", gatesPassed: [] } })).blockers.length).toBeGreaterThan(3);
  s.stop();
});

test("api cards endpoint: gaps block stable, markdown in both languages", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const r: any = await fetch(`http://localhost:${s.server.port}/api/cards/build`, {
    method: "POST",
    body: JSON.stringify({ release: { identity: { name: "j", version: "1", type: "stable", manifestHash: "x" } } }),
  }).then((x) => x.json());
  expect(r.blockers).toContain("missing: safety");
  expect(r.md.pt).toContain("Informações ausentes");
  expect(r.md.en).toContain("Missing information");
  s.stop();
});

test("api onboarding: steps in both languages, recommendation never over-promises", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const get = (p: string) => fetch(`http://localhost:${s.server.port}/api/${p}`).then((r) => r.json()) as Promise<any>;
  expect((await get("onboarding/steps?lang=pt"))[0].text).toContain("Bem-vindo");
  const r: any = await fetch(`http://localhost:${s.server.port}/api/onboarding/recommend`, {
    method: "POST",
    body: JSON.stringify({ hw: { cpuCores: 2, ramGB: 1, diskGB: 50, backend: "cpu" }, net: { nat: "symmetric", downMbps: 10, upMbps: 5 } }),
  }).then((x) => x.json());
  expect(r.mode).toBe("receiver");
  expect(r.relayNeeded).toBe(true);
  expect(r.texts.pt.length).toBeGreaterThan(0);
  s.stop();
});

test("studio tokenizer lab: weighted multi-source training, extending a base keeps ids, efficiency per PT/EN/code", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const call = (m: string, p: string, b?: unknown) => fetch(`http://localhost:${s.server.port}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  const inl = (id: string, text: string) => ({ id, kind: "inline", modality: "text", text: text.repeat(40) });
  await call("PUT", "workspace", { sources: [inl("en", "The quick brown fox jumps over the lazy dog. "), inl("pt", "A informação e a educação chegam à população. ")], mixtures: [] });
  const a = await call("POST", "tokenizer/train", { name: "enonly", sources: [{ source: "en", weight: 1 }], vocab: 300 });
  const b = await call("POST", "tokenizer/train", {
    name: "both",
    sources: [
      { source: "en", weight: 1 },
      { source: "pt", weight: 3 },
    ],
    extend: "bpe/enonly",
    vocab: 340,
  });
  expect(b.vocab).toBeGreaterThan(a.vocab);
  await call("PUT", "workspace", {
    sources: [inl("en", "The quick brown fox jumps over the lazy dog. "), inl("pt", "A informação e a educação chegam à população. ")],
    mixtures: [
      {
        id: "m",
        entries: [
          { source: "en", weight: 1, tokenizer: "text/bytes" },
          { source: "pt", weight: 0, weightEnd: 2, tokenizer: "text/bytes" },
        ],
        targets: { pt: 0.75, en: 0.25 },
      },
    ],
  });
  const m = await call("POST", "tokenizer/train", { name: "frommix", mixture: "m", vocab: 340 });
  expect(Object.keys(m.tokensPerChar.new).sort()).toEqual(["en", "pt"]);
  expect((await call("POST", "tokenizer/train", { name: "x", mixture: "nope" })).error).toContain("unknown mixture");
  expect(b.tokensPerChar.new.pt).toBeLessThan(b.tokensPerChar.base.pt);
  const e = await call("POST", "tokenizer/efficiency", { ids: ["bpe/enonly", "bpe/both"], texts: { pt: "A educação da população.", en: "The lazy dog.", code: "x = 1" } });
  expect(e.length).toBe(2);
  expect(e[1].tokensPerChar.pt).toBeLessThan(e[0].tokensPerChar.pt);
  s.stop();
});

test("studio quality endpoint reports passing checks", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const c = (await fetch(`http://localhost:${s.server.port}/api/quality`).then((r) => r.json())) as { ok: boolean }[];
  expect(c.length).toBe(8);
  expect(c.every((x) => x.ok)).toBe(true);
  s.stop();
});

test("api: an import that was running when the server stopped comes back as interrupted, with a notification", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    opts = { auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") };
  const first = startServer(opts);
  first.stop();
  const db = openDb(join(dir, "jabuti.db")); // what a crashed server leaves behind: a job that never finished
  db.set("jobs.open", JSON.stringify([{ id: "dead1234", kind: "huggingface", name: "big-corpus", dataset: "org/big-corpus", startedAt: 1 }]));
  const s = startServer(opts),
    call = (p: string) => fetch(`http://localhost:${s.server.port}/api/${p}`).then((r) => r.json()) as Promise<any>;
  const jobs = await call("jobs"),
    n = await call("notifications");
  expect(jobs.find((j: any) => j.id === "dead1234")).toMatchObject({ state: "failed", name: "big-corpus" });
  expect(jobs.find((j: any) => j.id === "dead1234").error).toContain("server stopped");
  expect(n.items[0]).toMatchObject({ level: "error", job: "dead1234" });
  s.stop();
  const again = startServer(opts); // reported once, not on every start
  expect(((await fetch(`http://localhost:${again.server.port}/api/jobs`).then((r) => r.json())) as any[]).some((j) => j.id === "dead1234")).toBe(false);
  again.stop();
});

test("api: asking a model that was deleted says so, instead of a file error", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const r = (await fetch(`http://localhost:${s.server.port}/api/generate`, { method: "POST", body: JSON.stringify({ model: "run:gone", prompt: "a", n: 1 }) }).then((x) => x.json())) as {
    error: string;
  };
  expect(r.error).toBe("the model run:gone no longer exists: choose another one");
  s.stop();
});

test("api: a streamed reply grows line by line and ends with the whole answer", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")),
    ckptPath = join(dir, "m.ckpt"),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath });
  await saveCheckpoint(ckptPath, new GPT({ vocab: 256, ctx: 16, dim: 16, heads: 2, layers: 1 }), 0);
  const ask = (stream: boolean) => fetch(`http://localhost:${s.server.port}/api/generate`, { method: "POST", body: JSON.stringify({ prompt: "ola", n: 6, temperature: 0, stream }) });
  const whole = (await (await ask(false)).json()) as { text: string };
  const lines = (await (await ask(true)).text())
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  expect(lines.at(-1)).toMatchObject({ done: true, text: whole.text, promptTokens: 3 });
  s.stop();
});

test("api: pause a run, resume it, then continue the finished model", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-pause-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const call = (m: string, p: string, b?: unknown) => fetch(`http://localhost:${s.server.port}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  const until = async (ok: (j: any) => boolean) => {
    for (let i = 0; i < 300; i++) {
      const j = await call("GET", "job");
      if (ok(j)) return j;
      await Bun.sleep(100);
    }
    throw new Error("timed out");
  };
  await call("PUT", "workspace", {
    sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) }],
    mixtures: [{ id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] }],
  });
  const body = { mixture: "m", steps: 2000, strategy: "sync", workers: 1, batch: 2, ctx: 8, dim: 16, heads: 2, layers: 1, lr: 0.003 };
  await call("POST", "train", body);
  await until((j) => j.step >= 5);
  // the model can be tried as it is, without stopping the run
  expect((await call("GET", "state")).training).toBe(true);
  expect((await call("POST", "generate", { model: "training", prompt: "ab", n: 3, temperature: 0.5 })).text.length).toBeGreaterThan(0);
  await call("POST", "pause", {});
  expect((await call("POST", "generate", { model: "training", prompt: "ab", n: 3, temperature: 0.5 })).error).toContain("no training run");
  expect(await call("GET", "job")).toBeNull();
  const [paused] = await call("GET", "paused");
  expect(paused).toMatchObject({ name: "m", steps: 2000 });
  expect(paused.step).toBeGreaterThanOrEqual(5);
  await call("POST", "resume", { id: paused.id });
  expect((await call("GET", "job")).step).toBeGreaterThanOrEqual(paused.step);
  await until((j) => j.done);
  for (let i = 0; i < 100 && !(await call("GET", "runs")).length; i++) await Bun.sleep(100);
  const runs = await call("GET", "runs");
  expect(runs.map((r: any) => r.name).filter((n: string) => !n.endsWith("-best"))).toEqual([paused.id]);
  expect(await call("GET", "paused")).toEqual([]);
  expect(await call("POST", "train", { ...body, steps: 3, init: `run:${paused.id}` })).toEqual({ ok: true });
  await until((j) => j.done);
  s.stop();
}, 60_000);

test("api: mixtures can nest, cycles are refused, and training reads the nested sources", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-nest-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`,
    call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  const sources = [
    { id: "a", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) },
    { id: "b", kind: "inline", modality: "text", text: "xyzxyzxyz ".repeat(40) },
  ];
  const e = (source: string) => ({ source, weight: 1, tokenizer: "text/bytes" });
  const loop = [
    { id: "x", entries: [{ mixture: "y", weight: 1 }] },
    { id: "y", entries: [{ mixture: "x", weight: 1 }, e("a")] },
  ];
  expect((await call("PUT", "workspace", { sources, mixtures: loop })).error).toContain("x > y > x");
  expect((await call("PUT", "workspace", { sources, mixtures: [{ id: "x", entries: [{ mixture: "ghost", weight: 1 }] }] })).error).toContain("ghost");
  const mixtures = [
    { id: "inner", entries: [e("a"), e("b")] },
    { id: "outer", entries: [{ mixture: "inner", weight: 1 }] },
  ];
  expect((await call("PUT", "workspace", { sources, mixtures })).ok).toBe(true);
  expect((await call("GET", "state")).workspace.mixtures[1].entries[0].mixture).toBe("inner");
  expect((await call("POST", "train", { mixture: "outer", steps: 2, strategy: "sync", workers: 0, batch: 2, ctx: 8, dim: 16, heads: 2, layers: 1, lr: 0.001 })).ok).toBe(true);
  await call("POST", "stop", {});
  s.stop();
}, 30_000);
