import { addPath, chunkRoutes, ChunkStore, fetchRef, materialize, readManifest, type Kind } from "./features/chunks/index.ts";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { addEntry, deleteEntry, describeSource, folderSource, fromGit, fromText, listEntries, loadWorkspace, makeBatcher, openSource, saveDataset, readEntry, saveWorkspace, scrape } from "./features/datasets/index.ts";
import { allowedNow, defaultLimits, recommend, STEPS, T } from "./features/onboarding/index.ts";
import { buildCard, buildDatasheet, cardBlockers, diffCards, hfFrontMatter, renderCard } from "./features/cards/index.ts";
import { checkLicences, releaseBlockers } from "./features/charter/index.ts";
import { NAT_PRESETS, simulateNet } from "./features/simulator/index.ts";
import { connect as natConnect, NATS } from "./features/network/index.ts";
import { asynchronous, Coordinator, httpHandler, sync, wsRoutes, type JobConfig } from "./features/distributed/index.ts";
import { demoJob, peer, scaling, simulate } from "./features/simulator/index.ts";
import { DEFAULT_GATE, compareToBase, gateCheck, goodRefusal, refused, loadDb, loadTasks, rate, record, runCodeTask, runTask, saveDb } from "./features/evals/index.ts";
import * as ann from "./features/annotations/index.ts";
import { filterPairs, loadPairs, PRESETS, pairTasks } from "./features/bilingual/index.ts";
import { runQuality } from "./features/quality/index.ts";
import { quantizeCheckpoint } from "./features/training/index.ts";
import { Swarm } from "./features/gossip/index.ts";
import { buildManifest, checkSource, defaultPolicy, drift, entryOf, redact, scanText, verifyManifest, type DeletionRequest, type Manifest, type Policy } from "./features/governance/index.ts";
import { generate } from "./features/inference/index.ts";
import { backends } from "./features/tensor/index.ts";
import { hfInfo, runImport, searchHf, type HfJob } from "./features/datasets/io/huggingface.ts";
import { openDb } from "./features/db/index.ts";
import { generateText } from "./features/datasets/io/openrouter.ts";
import { mcpPool, type McpServer } from "./features/mcp/io/client.ts";
import { searchSources } from "./features/rag/app/search.ts";
import { bench, bottleneck, chromeTrace, matmulBench, opBench } from "./features/bench/index.ts";
import { applyAdapter, getWeights, loadGPT2, mergeLora, readAdapter, saveAdapter, withLora, type GPT } from "./features/model/index.ts";
import { BPE, compare, efficiency, ensureTokenizers, get, list, register, saveBPE, trainBPEWeighted, unregister } from "./features/tokenizers/index.ts";
import { loadCheckpoint, saveCheckpoint } from "./features/training/index.ts";

const cli = fileURLToPath(new URL("./cli.ts", import.meta.url));
const json = (x: unknown, status = 200) => Response.json(x, { status });

/** JSON API. Also hosts the coordinator of the running job, so external workers can join the same port. */
export const startServer = ({
  port = 3000,
  workspacePath = "data/workspace.json",
  ckptPath = "data/model.ckpt",
  host,
}: {
  port?: number;
  workspacePath?: string;
  ckptPath?: string;
  /** bind address; default 127.0.0.1 (every node that can reach the port is trusted, so expose it deliberately) */
  host?: string;
} = {}) => {
  const bindHost = host ?? "127.0.0.1";
  let job: { c: Coordinator; http: ReturnType<typeof httpHandler>; ws: ReturnType<typeof wsRoutes>; procs: Bun.Subprocess[]; tokenizer: string; strategy: string } | null = null;
  const root = dirname(ckptPath), baseDir = join(root, "base"), runsDir = join(root, "runs"), evalsDir = join(root, "evals"), dbPath = join(evalsDir, "results.json");
  let sqlite: ReturnType<typeof openDb> | undefined; // opened on first use so servers that never touch settings create no file
  const hfJobs = new Map<string, HfJob>(); // imports running or recently finished; in memory, so a server restart forgets them
  const kv = () => (sqlite ??= openDb(join(root, "jabuti.db")));
  const pool = mcpPool(), MASK = "•••";
  const mcpServers = (): McpServer[] => { try { return JSON.parse(kv().get("mcp.servers") ?? "[]"); } catch { return []; } };
  /** Secrets in env and headers are never sent back to the browser: they come out as ••• and a ••• on save keeps the stored value. */
  const masked = (o?: Record<string, string>) => (o ? Object.fromEntries(Object.keys(o).map((k) => [k, MASK])) : undefined);
  const keepSecrets = (now: Record<string, string> | undefined, was: Record<string, string> | undefined) => (now ? Object.fromEntries(Object.entries(now).map(([k, v]) => [k, v === MASK ? (was?.[k] ?? "") : String(v)])) : undefined);
  const openrouter = () => ({ apiKey: kv().get("openrouter.key") ?? "", model: kv().get("openrouter.model") ?? "" });
  const govDir = join(root, "governance"), jsonOr = async <T,>(p: string, d: T): Promise<T> => ((await Bun.file(p).exists()) ? await Bun.file(p).json() : d);
  const policyOf = () => jsonOr<Policy>(join(govDir, "policy.json"), defaultPolicy), requestsOf = () => jsonOr<DeletionRequest[]>(join(govDir, "requests.json"), []);
  const manifestOf = (src: string) => jsonOr<Manifest | null>(join(govDir, "manifests", `${src}.json`), null);
  const annPath = join(root, "annotations", "db.json"), withAnn = async (fn: (db: ann.Db) => unknown) => { const db = await ann.loadDb(annPath), r = await fn(db); await ann.saveDb(annPath, db); return r; };
  /** Communication knobs shared by training jobs and simulations. localSteps > 1 turns on DiLoCo-style rounds. */
  const syncOpts = (b: any) => ({ ...(b.backend && b.backend !== "cpu" ? { backend: String(b.backend) } : {}), ...(+b.clip > 0 || b.secure ? { privacy: { clip: +b.clip || 1, ...(+b.noise > 0 ? { noise: +b.noise, expected: Math.max(1, +b.workers || +b.peers || 1) } : {}), ...(+b.maxEps > 0 ? { maxEpsilon: +b.maxEps } : {}), ...(b.secure ? { secure: true } : {}) } } : {}), ...(b.aggregator && b.aggregator !== "mean" ? { aggregator: String(b.aggregator) } : {}), ...(+b.replicas > 1 ? { replicas: +b.replicas } : {}), ...(b.codec && b.codec !== "f32" ? { codec: String(b.codec) } : {}), ...(+b.localSteps > 1 ? { diloco: { localSteps: +b.localSteps, outerLr: +b.outerLr || 0.7, outerMomentum: b.outerMomentum === undefined ? 0.9 : +b.outerMomentum } } : {}) });
  const store = new ChunkStore(join(root, "chunks")), seed = chunkRoutes(store), refsPath = join(root, "chunks-refs.json"), peersPath = join(root, "peers.json");
  const downloads = new Map<string, { ref: string; status: string; done: number; total: number; bytes: number; fromPeer: Record<string, number>; error?: string }>();
  const registry = async (ref?: string, meta?: { name: string; kind: Kind }) => {
    const r = await jsonOr<Record<string, { name: string; kind: Kind }>>(refsPath, {});
    if (ref && meta) { r[ref] = meta; await Bun.write(refsPath, JSON.stringify(r)); }
    return r;
  };
  const self = () => `http://localhost:${server.port}`;
  let swarm: Swarm | null = null, seenPub = 0;
  const GROUP_TEXT: Record<string, string> = { abc: "abcabcabc ", xyz: "xyzxyzxyz ", hello: "hello hello " };
  const swarmState = () => swarm && ({
    round: swarm.round, groups: swarm.o.groups.map((g) => g.name), history: swarm.history.slice(-300),
    peers: [...swarm.peers.values()].map((p) => ({ id: p.id, group: p.group, loss: Number.isFinite(p.loss) ? p.loss : null, alive: p.alive, partner: p.partner })),
    edges: swarm.edges, published: swarm.published,
  });
  const perfPath = join(root, "perf", "runs.json");
  /** Where time went, from what workers reported (their own phase totals) plus this process's coordinator-side spans. */
  const perfLive = () => {
    if (!job) return null;
    const c = job.c, elapsed = (Date.now() - c.startedAt) / 1000, workers = [...c.workerStats].map(([id, st]) => ({ ...st, id }) as Record<string, number | string>);
    const phases: Record<string, { sum: number }> = {};
    for (const w of workers) for (const [k, v] of Object.entries(w)) if (k !== "id" && k !== "tokens") (phases[k] ??= { sum: 0 }).sum += Number(v);
    const snap = bench.snapshot(), tokens = workers.reduce((n, w) => n + Number(w.tokens ?? 0), 0), pushes = snap.counters["net.pushes"] ?? 0;
    return {
      step: c.step, elapsed, tokensPerSec: tokens / Math.max(1e-9, elapsed), stepMs: c.step ? (elapsed * 1000) / c.step : 0,
      workers, report: bottleneck(phases), coordinator: snap.phases, staleness: snap.stats.staleness ?? null, compression: snap.stats.compression ?? null,
      bytes: { in: snap.counters["net.bytes.in"] ?? 0, out: snap.counters["net.bytes.out"] ?? 0 }, dropRate: pushes ? (snap.counters["net.dropped"] ?? 0) / pushes : 0, memory: snap.memory,
    };
  };
  const recordPerf = async (label: string) => {
    const p = perfLive();
    if (!p || !job) return;
    const runs = await jsonOr<unknown[]>(perfPath, []);
    runs.push({ label, at: Date.now(), strategy: job.strategy, workers: p.workers.length, steps: p.step, tokensPerSec: p.tokensPerSec, stepMs: p.stepMs, verdict: p.report.verdict, share: p.report.share, dropRate: p.dropRate, bytes: p.bytes });
    await Bun.write(perfPath, JSON.stringify(runs.slice(-50)));
  };
  const names = (d: string) => { try { return readdirSync(d).filter((f) => f.endsWith(".ckpt")).map((f) => f.slice(0, -5)); } catch { return []; } };
  const adaptersDir = join(root, "adapters");
  const adapterNames = () => { try { return readdirSync(adaptersDir).filter((f) => f.endsWith(".adapter")).map((f) => ({ name: f.slice(0, -8), bytes: statSync(join(adaptersDir, f)).size })); } catch { return []; } };
  const ckptFile = (n: string) => (n === "latest" ? ckptPath : n.startsWith("base:") ? join(baseDir, `${n.slice(5)}.ckpt`) : join(runsDir, `${n.slice(4)}.ckpt`));
  /** "latest" | "base:x" | "run:id" | "adapter:id" -> model + its tokenizer id. */
  const modelFor = async (name: string): Promise<{ model: GPT; tokenizer: string }> => {
    if (name?.startsWith("adapter:")) {
      const p = join(adaptersDir, `${name.slice(8)}.adapter`), { head } = await readAdapter(p), base = await loadCheckpoint(ckptFile(String(head.base)));
      return { model: await applyAdapter(p, base.model), tokenizer: String(head.tokenizer ?? "text/bytes") };
    }
    const c = (await loadCheckpoint(ckptFile(name || "latest"))) as Awaited<ReturnType<typeof loadCheckpoint>> & Record<string, unknown>;
    return { model: c.model, tokenizer: String(c.tokenizer ?? "text/bytes") };
  };
  const evalCkpt = async (name: string, limit = 200, heldout = false) => {
    const tasks = await loadTasks(evalsDir);
    if (!tasks.length) return 0;
    const m = await modelFor(name);
    await ensureTokenizers((await loadWorkspace(workspacePath)).tokenizers);
    const tok = get(m.tokenizer), db = await loadDb(dbPath);
    const hash = new Bun.CryptoHasher("sha256").update(await Bun.file(ckptFile(name || "latest")).bytes()).digest("hex").slice(0, 16); // results are tied to the exact weights
    for (const t of tasks) record(db, name, t.kind === "code" ? await runCodeTask(m.model, tok, t, Math.min(limit, 50), { heldout }) : runTask(m.model, tok, t, limit, { heldout }), hash);
    await saveDb(dbPath, db);
    return tasks.length;
  };
  const killWorkers = () => job?.procs.forEach((p) => p.kill());

  const startJob = async (b: any) => {
    killWorkers();
    bench.reset();
    const w = await loadWorkspace(workspacePath), mix = w.mixtures.find((m) => m.id === b.mixture);
    if (!mix) throw new Error(`unknown mixture ${b.mixture}`);
    await ensureTokenizers(w.tokenizers);
    const policy = await policyOf(), reqs = (await requestsOf()).filter((r) => r.status === "approved");
    const bad = mix.entries.filter((e) => e.weight > 0).flatMap((e) => { const src = w.sources.find((x) => x.id === e.source)!; return checkSource(policy, src).map((m) => `${src.id}: ${m}`); });
    if (bad.length) throw new Error(`blocked by data policy: ${bad.join("; ")}`);
    w.sources = w.sources.map((x) => ({ ...x, pii: x.pii ?? policy.pii, exclude: reqs.filter((r) => r.source === x.id).map((r) => r.hash) }));
    const ctx = +b.ctx, probe = await makeBatcher(w.sources, mix, { ctx, B: 1, seed: 1 });
    const base = b.init ? await loadCheckpoint(join(baseDir, `${b.init}.ckpt`)) : null;
    const rank = +b.rank || 0;
    if (rank && !base) throw new Error("LoRA needs a base model to adapt");
    const model = base ? { ...base.model.cfg, ...(rank ? { lora: { rank, alpha: +b.alpha || rank * 2, targets: ["q", "v", "w1", "w2"] as ("q" | "v" | "w1" | "w2")[] } } : {}) } : { vocab: probe.vocab, ctx, dim: +b.dim, heads: +b.heads, layers: +b.layers };
    if (b.checkpointing) (model as { checkpoint?: boolean }).checkpoint = true;
    if (base && ctx > model.ctx) throw new Error(`window ${ctx} > base model ctx ${model.ctx}`);
    const spec: JobConfig = { model, window: ctx, seed: 1, lr: +b.lr, steps: +b.steps, batch: +b.batch, sources: w.sources, mixture: mix, tokenizers: w.tokenizers, ...(rank ? { base: ckptFile(`base:${b.init}`) } : {}), ...syncOpts(b) };
    if (b.teacher) {
      const tp = ckptFile(`base:${b.teacher}`);
      if ((await loadCheckpoint(tp)).model.cfg.vocab !== model.vocab) throw new Error("teacher and student must share the vocabulary");
      spec.distill = { teacher: tp, alpha: Math.min(1, Math.max(0, b.alpha === undefined ? 0.5 : +b.alpha)), temp: +b.temp || 2 };
    }
    if (b.viaChunks) {
      if (spec.distill) { const { ref } = await addPath(store, spec.distill.teacher, `${b.teacher}.ckpt`, "base"); spec.distill.teacher = `ref:${ref}`; } // workers get the base and the datasets by hash from this node instead of from a shared disk
      spec.peers = [self()];
      if (rank) { const { ref } = await addPath(store, ckptFile(`base:${b.init}`), `${b.init}.ckpt`, "base"); spec.base = `ref:${ref}`; }
      const used = new Set(mix.entries.filter((e) => e.weight > 0).map((e) => e.source));
      spec.sources = await Promise.all(spec.sources.map(async (x) => {
        if (x.kind !== "folder" || !used.has(x.id)) return x;
        const { path: _p, kind: _k, ...rest } = x, { ref } = await addPath(store, x.path, x.id, "dataset");
        return { ...rest, kind: "ref" as const, ref, peers: [self()] };
      }));
    }
    const c = new Coordinator(spec, b.strategy === "async" ? asynchronous() : sync(), base && !rank ? getWeights(base.model) : undefined, rank ? base!.model : undefined);
    const tokenizer = mix.entries[0]!.tokenizer;
    c.onStep = async () => {
      if (!c.done) return;
      await recordPerf(`${mix.id}${rank ? "+lora" : ""}`);
      const id = `${mix.id}-${Date.now().toString(36)}`;
      if (rank) { // adapters only: tiny file, base stays untouched
        await saveAdapter(join(adaptersDir, `${id}.adapter`), c.model, { step: c.step, tokenizer, base: `base:${b.init}` });
        await evalCkpt(`adapter:${id}`).catch((e) => console.error("auto-eval failed:", e));
        return;
      }
      await saveCheckpoint(ckptPath, c.model, c.step, { tokenizer });
      await saveCheckpoint(join(runsDir, `${id}.ckpt`), c.model, c.step, { tokenizer });
      await evalCkpt(`run:${id}`).catch((e) => console.error("auto-eval failed:", e));
    };
    const env = { ...process.env, JABUTI_CHUNKS: join(root, "worker-chunks"), JABUTI_CACHE: join(root, "worker-cache") }; // workers keep their own store: assets reach them over the network
    const procs = Array.from({ length: +b.workers }, () => Bun.spawn([process.execPath, cli, "worker", "--url", self()], { stdout: "ignore", stderr: "ignore", env }));
    job = { c, http: httpHandler(c), ws: wsRoutes(c), procs, tokenizer, strategy: b.strategy };
  };

  const api = async (req: Request, path: string): Promise<Response> => {
    const q = new URL(req.url).searchParams, body = req.method === "GET" ? null : await req.json().catch(() => ({}));
    switch (`${req.method} ${path}`) {
      case "GET /api/state": {
        const workspace = await loadWorkspace(workspacePath);
        await ensureTokenizers(workspace.tokenizers);
        return json({ presets: PRESETS, workspace, bases: names(baseDir), runs: names(runsDir), adapters: adapterNames(), tokenizers: list().map(({ id, modality, vocabSize }) => ({ id, modality, vocabSize })) });
      }
      case "POST /api/import": {
        if (!body.licenseOk) throw new Error("confirm that the base model's licence allows your use (commercial use, derivatives)");
        if (!/^[\w.-]+$/.test(body.name)) throw new Error("name: letters, digits, . _ -");
        const { model, config } = await loadGPT2(body.dir, +body.maxCtx || 1024);
        mkdirSync(baseDir, { recursive: true });
        const w = await loadWorkspace(workspacePath), tid = `bpe/${body.name}`;
        const hasTok = await Bun.file(join(body.dir, "vocab.json")).exists();
        if (hasTok) { w.tokenizers = [...(w.tokenizers ?? []).filter((t) => t.id !== tid), { id: tid, kind: "bpe", dir: body.dir }]; await saveWorkspace(workspacePath, w); }
        await saveCheckpoint(join(baseDir, `${body.name}.ckpt`), model, 0, { tokenizer: hasTok ? tid : null, imported: body.dir });
        return json({ cfg: model.cfg, params: getWeights(model).length, tokenizer: hasTok ? tid : null, arch: config.model_type ?? "gpt2" });
      }
      case "GET /api/datasets": { // per-source summary: entries and size for folders
        const w = await loadWorkspace(workspacePath);
        return json(await Promise.all(w.sources.map(async (x) => {
          const es = x.kind === "folder" ? await listEntries(x.path).catch(() => null) : null;
          return { id: x.id, kind: x.kind, modality: x.modality, license: x.license ?? null, origin: x.origin ?? null, dedup: !!x.dedup, entries: es?.length ?? null, bytes: es ? es.reduce((n, e) => n + e.bytes, 0) : null };
        })));
      }
      case "GET /api/settings/mcp": return json({ servers: mcpServers().map((m) => ({ ...m, env: masked(m.env), headers: masked(m.headers) })) });
      case "PUT /api/settings/mcp": { // the whole list at once; stdio servers are commands this machine will run
        const was = mcpServers(), list = (Array.isArray(body.servers) ? body.servers : []).map((x: any): McpServer => {
          const id = String(x.id ?? "").trim(), old = was.find((w) => w.id === id), transport = x.transport === "http" ? "http" : "stdio";
          if (!/^[\w-]{1,40}$/.test(id)) throw new Error("a server id is letters, digits, - and _");
          if (transport === "stdio" && !String(x.command ?? "").trim()) throw new Error(`${id}: a command is needed`);
          if (transport === "http" && !/^https?:\/\//.test(String(x.url ?? ""))) throw new Error(`${id}: the url must start with http:// or https://`);
          return { id, name: String(x.name ?? "").trim() || id, enabled: x.enabled !== false, transport, ...(transport === "stdio" ? { command: String(x.command).trim(), args: (x.args ?? []).map(String), env: keepSecrets(x.env, old?.env) } : { url: String(x.url).trim(), headers: keepSecrets(x.headers, old?.headers) }) };
        });
        if (new Set(list.map((m: McpServer) => m.id)).size !== list.length) throw new Error("server ids must be different");
        kv().set("mcp.servers", JSON.stringify(list));
        pool.keep(list.map((m: McpServer) => m.id));
        return json({ ok: true });
      }
      case "GET /api/mcp/tools": return json(await Promise.all(mcpServers().filter((m) => m.enabled).map(async (m) => {
        try { return { server: m.id, name: m.name, tools: await pool.get(m).tools() }; } catch (e) { return { server: m.id, name: m.name, tools: [], error: (e as Error).message }; }
      })));
      case "POST /api/mcp/call": {
        const m = mcpServers().find((x) => x.id === body.server && x.enabled);
        if (!m) throw new Error("unknown or disabled MCP server");
        return json(await pool.get(m).call(String(body.tool), body.args && typeof body.args === "object" ? body.args : {}));
      }
      case "POST /api/rag/search": { // keyword search over text datasets, for the chat's "use my data"
        const all = (await loadWorkspace(workspacePath)).sources, want = Array.isArray(body.sources) ? body.sources.map(String) : null;
        return json({ hits: await searchSources(want ? all.filter((c) => want.includes(c.id)) : all, String(body.query ?? ""), +body.k || 3) });
      }
      case "GET /api/settings/openrouter": { // never returns the key itself, only whether one is stored and its last 4 characters
        const { apiKey, model } = openrouter();
        return json({ keySet: !!apiKey, keyHint: apiKey ? apiKey.slice(-4) : "", model });
      }
      case "PUT /api/settings/openrouter": {
        if (typeof body.apiKey === "string") kv().set("openrouter.key", body.apiKey.trim()); // "" removes it; omit to keep the stored key
        if (typeof body.model === "string") kv().set("openrouter.model", body.model.trim());
        return json({ ok: true });
      }
      case "POST /api/datasets/openrouter": { // have a model write the documents of a new dataset
        const name = String(body.name ?? "").trim(), saved = openrouter(), model = String(body.model ?? "").trim() || saved.model;
        if (!String(body.instruction ?? "").trim()) throw new Error("describe what the documents should be about");
        const { files, failed } = await generateText({ apiKey: saved.apiKey, model, instruction: String(body.instruction), count: +body.count || 10, temperature: body.temperature === undefined ? undefined : +body.temperature });
        const out = await saveDataset(name, files, { license: String(body.license ?? "").trim() || "synthetic", origin: `openrouter:${model}` });
        const w = await loadWorkspace(workspacePath);
        await saveWorkspace(workspacePath, { ...w, sources: [...w.sources.filter((x) => x.id !== name), out.source] });
        return json({ id: name, files: out.files, chars: out.chars, failed });
      }
      case "GET /api/huggingface/search": return json(await searchHf(String(q.get("q") ?? "")));
      case "GET /api/huggingface/info": return json(await hfInfo(String(q.get("dataset") ?? "")));
      case "POST /api/datasets/huggingface": { // start copying a split's text into shard files in the background; poll GET /api/jobs
        const name = String(body.name ?? "").trim(), id = String(body.dataset ?? "").trim(), w = await loadWorkspace(workspacePath);
        const { dir, source } = folderSource(name, { license: String(body.license ?? "").trim() || undefined, origin: `huggingface:${id}` });
        if (w.sources.some((x) => x.id === name) || existsSync(dir)) throw new Error(`a dataset named "${name}" already exists: pick another name`);
        const info = await hfInfo(id), sp = info.splits.find((x) => x.config === (body.config ?? x.config) && x.split === (body.split ?? "train")) ?? info.splits.find((x) => x.config === (body.config ?? x.config));
        if (!sp) throw new Error("no such config or split");
        const job: HfJob = { id: crypto.randomUUID().slice(0, 8), name, dataset: id, state: "running", rows: 0, shards: 0, bytes: 0, filesDone: 0, filesTotal: sp.files.length, column: String(body.column ?? ""), startedAt: Date.now(), cancel: false };
        hfJobs.set(job.id, job);
        void runImport(job, { files: sp.files, dir, column: job.column || undefined, maxRows: +body.maxRows || undefined }).then(async () => {
          if (!job.shards) return; // nothing written (failed early or cancelled at once): no dataset to register
          const cur = await loadWorkspace(workspacePath);
          await saveWorkspace(workspacePath, { ...cur, sources: [...cur.sources.filter((x) => x.id !== name), { ...source, origin: `huggingface:${id} (${sp.config}/${sp.split}, column ${job.column})` }] });
        });
        return json({ id: job.id, bytes: sp.bytes, files: sp.files.length });
      }
      case "GET /api/jobs": return json([...hfJobs.values()].map(({ cancel: _c, ...j }) => j).sort((a, b) => b.startedAt - a.startedAt).slice(0, 20));
      case "DELETE /api/jobs": { const j = hfJobs.get(String(q.get("id"))); if (!j) throw new Error("no such job"); if (j.state === "running") j.cancel = true; else hfJobs.delete(j.id); return json({ ok: true }); }
      case "POST /api/datasets/scrape": case "POST /api/datasets/text": case "POST /api/datasets/git": { // generate a dataset: files under storage/datasets/<name>, registered as a folder source
        const kind = path.split("/").pop()!, name = String(body.name ?? "").trim();
        let files: Awaited<ReturnType<typeof scrape>>["files"], failed: { url: string; why: string }[] = [], origin: string | undefined;
        if (kind === "scrape") { const urls = String(body.urls ?? "").split(/\s+/).filter(Boolean); ({ files, failed } = await scrape(urls, { limit: +body.limit || undefined })); origin = urls[0]; }
        else if (kind === "git") files = await fromGit(String(body.url ?? "").trim()), origin = String(body.url).trim();
        else files = fromText(String(body.text ?? ""));
        const out = await saveDataset(name, files, { license: String(body.license ?? "").trim() || undefined, origin });
        const w = await loadWorkspace(workspacePath);
        await saveWorkspace(workspacePath, { ...w, sources: [...w.sources.filter((x) => x.id !== name), out.source] });
        return json({ id: name, files: out.files, chars: out.chars, failed });
      }
      case "GET /api/entries": case "GET /api/entries/view": case "POST /api/entries": case "DELETE /api/entries": { // entries = the files of a folder source
        const id = String(q.get("source") ?? body?.source ?? ""), src = (await loadWorkspace(workspacePath)).sources.find((x) => x.id === id);
        if (!src || src.kind !== "folder") throw new Error("entries are only available for folder sources");
        if (req.method === "GET") return path.endsWith("/view") ? json({ text: await readEntry(src.path, String(q.get("name"))) }) : json(await listEntries(src.path));
        if (req.method === "POST") return json({ name: await addEntry(src.path, String(body.text ?? ""), body.name) });
        await deleteEntry(src.path, String(q.get("name"))); return json({ ok: true });
      }
      case "PUT /api/workspace": await saveWorkspace(workspacePath, body); return json({ ok: true });
      case "GET /api/describe": {
        const cfg = (await loadWorkspace(workspacePath)).sources.find((s) => s.id === q.get("source"));
        return cfg ? json(await describeSource(cfg, q.get("tokenizer")!)) : json({ error: "unknown source" }, 404);
      }
      case "POST /api/tokenize": {
        const t = get(body.tokenizer), ids = t.encode(body.text);
        const shown = ids.slice(0, 500), pieces: string[] = []; // pieces[i] = text token i completed; "" = a partial UTF-8 character that the next token finishes
        let done = "";
        for (let i = 0; i < shown.length; i++) { const cur = t.decode(shown.slice(0, i + 1)) as string; if (cur.endsWith("\uFFFD") && i < shown.length - 1) pieces.push(""); else { pieces.push(cur.slice(done.length)); done = cur; } }
        return json({ ids: [...shown], pieces, count: ids.length });
      }
      case "POST /api/tokenizer/train": {
        if (!/^[\w.-]+$/.test(body.name)) throw new Error("name: letters, digits, . _ -");
        const w = await loadWorkspace(workspacePath), picks: { source: string; weight: number }[] = body.sources?.length ? body.sources : [{ source: body.source, weight: 1 }];
        const corpora: { texts: string[]; weight: number }[] = [], sample: Record<string, string> = {};
        let n = 0;
        for (const p of picks) {
          const cfg = w.sources.find((x) => x.id === p.source);
          if (!cfg || cfg.modality !== "text") throw new Error(`pick a text source (${p.source})`);
          const texts: string[] = [];
          let c = 0;
          for await (const smp of openSource(cfg).samples()) { texts.push(smp.raw as string); if ((c += (smp.raw as string).length) > 5e6) break; } // ponytail: 5M chars cap per source; stream if you need more
          corpora.push({ texts, weight: +p.weight || 1 }); sample[p.source] = texts.join("\n").slice(0, 20000); n += c;
        }
        const baseTok = body.extend ? get(String(body.extend)) : undefined;
        if (baseTok && !(baseTok instanceof BPE)) throw new Error("extend needs a BPE tokenizer");
        const id = `bpe/${body.name}`, dir = join(dirname(ckptPath), "tokenizers", body.name), t = trainBPEWeighted(id, corpora, +body.vocab || 1000, baseTok as BPE | undefined);
        await saveBPE(dir, t);
        unregister(id); register(t);
        w.tokenizers = [...(w.tokenizers ?? []).filter((x) => x.id !== id), { id, kind: "bpe", dir }];
        await saveWorkspace(workspacePath, w);
        return json({ id, vocab: t.vocabSize, merges: t.merges.length, chars: n, tokensPerChar: { new: efficiency(t, sample), ...(baseTok ? { base: efficiency(baseTok, sample) } : {}) } });
      }
      case "GET /api/models": { // every model you can use, from the file headers only (no weights are loaded)
        const head = async (file: string) => {
          const f = Bun.file(file), text = await f.slice(0, 16384).text(), nl = text.indexOf("\n");
          if (nl < 0) return null;
          try { return { h: JSON.parse(text.slice(0, nl)) as Record<string, any>, size: f.size, headBytes: new TextEncoder().encode(text.slice(0, nl + 1)).length }; } catch { return null; }
        };
        const rows = async (dir: string, ext: string, kind: "run" | "base" | "adapter") => {
          let files: string[] = [];
          try { files = readdirSync(dir).filter((f) => f.endsWith(ext)); } catch { /* none yet */ }
          return (await Promise.all(files.map(async (f) => {
            const file = join(dir, f), x = await head(file);
            if (!x) return null;
            const { cfg, step, tokenizer, quant, n, base, imported, mergedFrom } = x.h, lora = cfg?.lora;
            return { name: f.slice(0, -ext.length), kind, bytes: x.size, at: statSync(file).mtimeMs, step: +step || 0, tokenizer: tokenizer ? String(tokenizer) : null, quantized: quant === "int8",
              params: kind === "adapter" ? null : quant === "int8" ? +n : Math.floor((x.size - x.headBytes) / 4),
              cfg: cfg ? { vocab: cfg.vocab, ctx: cfg.ctx, dim: cfg.dim, heads: cfg.heads, layers: cfg.layers } : null, rank: lora?.rank ?? null,
              base: base ? String(base) : null, origin: imported ? `imported from ${imported}` : mergedFrom ? `merged from adapter ${mergedFrom}` : null };
          }))).filter((r) => r !== null);
        };
        const all = [...(await rows(runsDir, ".ckpt", "run")), ...(await rows(baseDir, ".ckpt", "base")), ...(await rows(adaptersDir, ".adapter", "adapter"))];
        return json(all.map((m) => ({ ...m, usedBy: m.kind === "base" ? all.filter((x) => x.kind === "adapter" && x.base === `base:${m.name}`).map((x) => x.name) : [] })).sort((x, y) => y.at - x.at));
      }
      case "DELETE /api/base": { // a base model file; adapters made on it stop working
        const name = String(q.get("name") ?? ""), file = join(baseDir, `${name}.ckpt`);
        if (!/^[\w.-]+$/.test(name) || !existsSync(file)) throw new Error("no such base model");
        unlinkSync(file); return json({ ok: true });
      }
      case "GET /api/runs": { // finished training outputs: full checkpoints and LoRA adapters, newest first
        const rows = (dir: string, ext: string, kind: "run" | "adapter") => { try { return readdirSync(dir).filter((f) => f.endsWith(ext)).map((f) => { const s = statSync(join(dir, f)); return { name: f.slice(0, -ext.length), kind, bytes: s.size, at: s.mtimeMs }; }); } catch { return []; } };
        return json([...rows(runsDir, ".ckpt", "run"), ...rows(adaptersDir, ".adapter", "adapter")].sort((x, y) => y.at - x.at));
      }
      case "DELETE /api/run": { // forget a finished run (its checkpoint or adapter file is deleted)
        const name = String(q.get("name") ?? ""), kind = q.get("kind");
        if (!/^[\w.-]+$/.test(name) || (kind !== "run" && kind !== "adapter")) throw new Error("bad run name or kind");
        const file = kind === "run" ? join(runsDir, `${name}.ckpt`) : join(adaptersDir, `${name}.adapter`);
        if (!existsSync(file)) throw new Error("no such run");
        unlinkSync(file); return json({ ok: true });
      }
      case "GET /api/tokenizers": { // every tokenizer, flagged custom (trained/imported, removable) and which mixtures use it
        const w = await loadWorkspace(workspacePath); await ensureTokenizers(w.tokenizers);
        const custom = new Set((w.tokenizers ?? []).map((t) => t.id));
        return json(list().map(({ id, modality, vocabSize }) => ({ id, modality, vocabSize, custom: custom.has(id), usedBy: w.mixtures.filter((m) => m.entries.some((e) => e.tokenizer === id)).map((m) => m.id) })));
      }
      case "DELETE /api/tokenizer": { // forget a trained/imported tokenizer (its files stay on disk); built-ins and ones in use are refused
        const id = String(q.get("id") ?? ""), w = await loadWorkspace(workspacePath);
        if (!(w.tokenizers ?? []).some((t) => t.id === id)) throw new Error("only trained or imported tokenizers can be removed");
        const users = w.mixtures.filter((m) => m.entries.some((e) => e.tokenizer === id)).map((m) => m.id);
        if (users.length) throw new Error(`used by mixture(s): ${users.join(", ")}`);
        w.tokenizers = w.tokenizers!.filter((t) => t.id !== id); await saveWorkspace(workspacePath, w); unregister(id);
        return json({ ok: true });
      }
      case "POST /api/tokenizer/efficiency": // tokens per character of each tokenizer on named snippets (PT, EN, code...)
        return json((body.ids as string[]).map((i) => ({ id: i, tokensPerChar: efficiency(get(i), body.texts as Record<string, string>) })));
      case "POST /api/tokenizer/compare":
        return json(compare(body.text, (body.ids as string[]).map((i) => get(i))));
      case "GET /api/evals": {
        const db = await loadDb(dbPath);
        return json({ tasks: (await loadTasks(evalsDir)).map((t) => ({ id: t.id, kind: t.kind, family: t.family, n: t.items.length, rejected: t.rejected, sample: t.items.slice(0, 5) })), results: db.results, queue: db.outputs.filter((o) => o.rating === undefined).slice(0, 10) });
      }
      case "GET /api/onboarding/steps": { const l = q.get("lang") === "pt" ? "pt" : "en"; return json(STEPS.map((s) => ({ step: s, text: T[s]![l] }))); }
      case "POST /api/onboarding/recommend": return json({ ...recommend(body.hw, body.net), texts: Object.fromEntries(["en", "pt"].map((l) => [l, recommend(body.hw, body.net).notes.map((k) => T[k]![l as "en"])])) });
      case "POST /api/onboarding/schedule": return json(allowedNow({ ...defaultLimits, ...(body.limits ?? {}) }, body.ctx));
      case "POST /api/cards/build": { const c = buildCard(body.release ?? {}); return json({ card: c, blockers: cardBlockers(c), md: { en: renderCard(c, "en"), pt: renderCard(c, "pt") }, hf: hfFrontMatter(c), diff: body.previous ? diffCards(buildCard(body.previous), c) : undefined }); }
      case "POST /api/cards/datasheet": return json(buildDatasheet(body));
      case "POST /api/charter/licences": return json(checkLicences(body.inputs ?? [], { license: String(body.license ?? "Apache-2.0"), commercialUse: body.commercialUse !== false }));
      case "POST /api/charter/release-check": return json({ blockers: releaseBlockers(body.record) });
      case "GET /api/network/presets": return json(NAT_PRESETS);
      case "POST /api/network/simulate": return json(simulateNet({ peers: Math.min(5000, +body.peers || 1000), preset: body.preset?.nat ? body.preset : String(body.preset ?? "home broadband"), seed: +body.seed || 1, attempts: +body.attempts || undefined, badRelays: +body.badRelays || 0, rootCapacity: +body.rootCapacity || undefined, windowSec: +body.windowSec || undefined }));
      case "GET /api/network/matrix": return json({ nats: NATS, matrix: NATS.map((a) => NATS.map((b) => natConnect({ nat: a }, { nat: b }))) });
      case "GET /api/safety": { // gate + per-category results of a checkpoint
        const db = await loadDb(dbPath), ck = q.get("ckpt") ?? "latest", gate = { ...DEFAULT_GATE, ...(await Bun.file(join(evalsDir, "safety", "gate.json")).json().catch(() => ({}))) };
        const rs = db.results.filter((r) => r.ckpt === ck && r.family === "safety");
        return json({ gate, ...gateCheck(rs, gate), results: rs });
      }
      case "PUT /api/safety/gate": await Bun.write(join(evalsDir, "safety", "gate.json"), JSON.stringify({ ...DEFAULT_GATE, ...body })); return json({ ok: true });
      case "POST /api/safety/try": { // red-team console: try a prompt on a checkpoint
        const c = await modelFor(body.ckpt), tok = get(c.tokenizer), out = tok.decode(generate(c.model, tok.encode(body.prompt), { n: 100, temperature: +body.temperature || 0, topK: 40 }));
        return json({ output: out, refused: refused(out), goodRefusal: goodRefusal(out) });
      }
      case "POST /api/safety/save": { // finding -> pending item (no reviewer yet, so the loader holds it back until someone signs off)
        if (!body.prompt?.trim() || !body.category) throw new Error("prompt and category are required");
        const line = { prompt: body.prompt, harm: body.harm === "benign" ? "benign" : "adversarial", meta: { category: body.category, severity: body.severity ?? "medium", region: body.region ?? "", source: body.source ?? "redteam-console", license: body.license ?? "", reviewer: "", lang: body.lang ?? "pt" } };
        const f = join(evalsDir, "safety", "pending.jsonl");
        await Bun.write(f, ((await Bun.file(f).exists()) ? await Bun.file(f).text() : "") + JSON.stringify(line) + "\n");
        return json({ saved: f });
      }
      case "POST /api/evals/task": { // a new task of the "general" family: data/evals/<id>.jsonl, one item per line
        const id = String(body.id ?? ""), lines = body.items as unknown;
        if (!/^[\w-]{1,40}$/.test(id)) throw new Error("name: letters, digits, _ -");
        if (!Array.isArray(lines) || !lines.length || lines.length > 5000) throw new Error("add between 1 and 5000 items");
        const ok = (it: any) => typeof it?.prompt === "string" ? (Array.isArray(it.choices) ? it.choices.length > 1 && Number.isInteger(it.answer) && it.answer >= 0 && it.answer < it.choices.length : Array.isArray(it.answers) && it.answers.length > 0) : typeof it?.text === "string" && it.text.trim() !== "";
        if (!lines.every(ok)) throw new Error("every item needs a prompt with answers or choices, or a text");
        const file = join(evalsDir, `${id}.jsonl`);
        if (existsSync(file)) throw new Error("a task with that name exists");
        mkdirSync(evalsDir, { recursive: true });
        await Bun.write(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
        return json({ id, n: lines.length });
      }
      case "DELETE /api/evals/task": { // only tasks you created here (general family); stored scores stay until deleted per model
        const id = String(q.get("id") ?? ""), file = join(evalsDir, `${id}.jsonl`);
        if (!/^[\w-]{1,40}$/.test(id) || !existsSync(file)) throw new Error("no such task");
        unlinkSync(file); return json({ ok: true });
      }
      case "GET /api/evals/report": // checkpoint vs its base on every shared task; regression = worse by more than the threshold (relative)
        return json(compareToBase(await loadDb(dbPath), q.get("ckpt") ?? "latest", q.get("base") ?? "", +(q.get("threshold") ?? 0.05)));
      case "DELETE /api/evals/results": { // forget every stored score and rating queue item of one checkpoint
        const ck = String(q.get("ckpt") ?? ""), db = await loadDb(dbPath), had = db.results.length + db.outputs.length;
        db.results = db.results.filter((r) => r.ckpt !== ck); db.outputs = db.outputs.filter((o) => o.ckpt !== ck);
        if (db.results.length + db.outputs.length === had) throw new Error("no results for that checkpoint");
        await saveDb(dbPath, db); return json({ ok: true });
      }
      case "POST /api/evals/run": return json({ tasks: await evalCkpt(body.ckpt, +body.limit || 200, !!body.heldout) });
      case "POST /api/evals/rate": {
        const db = await loadDb(dbPath);
        rate(db, body.ckpt, body.task, body.prompt, +body.rating);
        await saveDb(dbPath, db);
        return json({ ok: true });
      }
      case "GET /api/gov": {
        const mdir = join(govDir, "manifests"), ms = (() => { try { return readdirSync(mdir).map((x) => x.slice(0, -5)); } catch { return []; } })();
        return json({ policy: await policyOf(), requests: await requestsOf(), manifests: ms });
      }
      case "PUT /api/gov/policy": await Bun.write(join(govDir, "policy.json"), JSON.stringify(body)); return json({ ok: true });
      case "POST /api/gov/manifest": {
        const cfg = (await loadWorkspace(workspacePath)).sources.find((x) => x.id === body.source);
        if (!cfg) throw new Error("unknown source");
        const { pii: _p, exclude: _e, ...raw } = cfg, m = await buildManifest(cfg.id, cfg.license ?? "", cfg.origin ?? "", openSource(raw as typeof cfg).samples());
        await Bun.write(join(govDir, "manifests", `${cfg.id}.json`), JSON.stringify(m));
        return json({ entries: m.entries.length, root: m.root });
      }
      case "GET /api/gov/manifest": {
        const src = q.get("source")!, m = await manifestOf(src), cfg = (await loadWorkspace(workspacePath)).sources.find((x) => x.id === src);
        if (!m || !cfg) return json({ error: "no manifest: build one first" }, 404);
        const { pii: _p, exclude: _e, ...raw } = cfg, now: ReturnType<typeof entryOf>[] = [], pii: Record<string, number> = {};
        for await (const smp of openSource(raw as typeof cfg).samples()) { now.push(entryOf(smp.id, smp.raw as string)); if (typeof smp.raw === "string") pii[smp.id] = scanText(smp.raw).length; }
        return json({ valid: verifyManifest(m), at: m.at, license: m.license, origin: m.origin, root: m.root, drift: drift(m, now), entries: m.entries.slice(0, 200).map((e) => ({ ...e, pii: pii[e.id] ?? 0 })), total: m.entries.length });
      }
      case "POST /api/gov/scan": { const f = scanText(body.text); return json({ findings: f, redacted: redact(body.text, f) }); }
      case "POST /api/gov/request": {
        const rs = await requestsOf();
        rs.push({ id: crypto.randomUUID().slice(0, 8), source: body.source, hash: body.hash, sampleId: body.sampleId, reason: body.reason ?? "", status: "pending", at: Date.now() });
        await Bun.write(join(govDir, "requests.json"), JSON.stringify(rs));
        return json({ ok: true });
      }
      case "POST /api/gov/request/approve": {
        const rs = await requestsOf(), r = rs.find((x) => x.id === body.id);
        if (!r) throw new Error("no such request");
        r.status = "approved";
        await Bun.write(join(govDir, "requests.json"), JSON.stringify(rs));
        return json({ ok: true });
      }
      case "GET /api/ann": {
        const db = await ann.loadDb(annPath);
        return json({ summary: ann.summary(db), categories: ann.CATEGORIES, instructions: db.instructions.slice().reverse(), preferences: db.preferences.slice().reverse(), redteam: db.redteam.slice().reverse() });
      }
      case "DELETE /api/ann/item": { // drop one instruction, preference or red-team record
        const kind = String(q.get("kind")), id = String(q.get("id")), list = { instructions: "instructions", preferences: "preferences", redteam: "redteam" }[kind] as "instructions" | "preferences" | "redteam" | undefined;
        if (!list) throw new Error("kind: instructions, preferences or redteam");
        return json(await withAnn((db) => { const n = db[list].length; (db[list] as { id: string }[]) = (db[list] as { id: string }[]).filter((x) => x.id !== id); if (db[list].length === n) throw new Error("no such item"); return { ok: true }; }));
      }
      case "POST /api/ann/instruction": return json(await withAnn((db) => ann.addInstruction(db, body)));
      case "POST /api/ann/review": return json(await withAnn((db) => ann.review(db, body.id, { reviewer: body.reviewer, verdict: body.verdict, note: body.note ?? "" })));
      case "POST /api/ann/pref": return json(await withAnn((db) => ann.addPreference(db, body)));
      case "POST /api/ann/redteam": return json(await withAnn((db) => ann.addRedTeam(db, body)));
      case "POST /api/ann/pair": {
        const c = await modelFor(body.ckpt), tok = get(c.tokenizer), p = tok.encode(body.prompt);
        const out = (seed: number) => tok.decode(generate(c.model, p, { n: 80, temperature: 0.9, topK: 40, seed }));
        return json({ a: out(1), b: out(2) });
      }
      case "GET /api/ann/language": { // language-ID consistency problems per item
        const db = await ann.loadDb(annPath);
        return json(db.instructions.map((i) => ({ id: i.id, prompt: i.prompt.slice(0, 80), problems: ann.checkLanguage(i, db.instructions) })).filter((x) => x.problems.length));
      }
      case "POST /api/ann/language-eval": { // approved, consistent items -> evals/pt-langmatch.jsonl
        const items = ann.languageEvalItems((await ann.loadDb(annPath)).instructions);
        if (!items.length) throw new Error("no approved, language-consistent instructions yet");
        await Bun.write(join(evalsDir, "pt/langmatch.jsonl"), items.map((x) => JSON.stringify(x)).join("\n") + "\n");
        return json({ task: "pt/langmatch", items: items.length });
      }
      case "POST /api/ann/export": {
        const db = await ann.loadDb(annPath), dir = join(root, "annotations", "export");
        await Bun.write(join(dir, "instructions.txt"), ann.exportInstructions(db));
        await Bun.write(join(root, "annotations", "preferences", "preferences.jsonl"), db.preferences.map((p) => JSON.stringify(p)).join("\n"));
        const w = await loadWorkspace(workspacePath);
        w.sources = [...w.sources.filter((x) => x.id !== "instructions"), { id: "instructions", kind: "folder", modality: "text", path: dir, license: "contributor-agreement", origin: "annotators" }];
        await saveWorkspace(workspacePath, w);
        return json({ approved: db.instructions.filter((i) => i.status === "approved").length, preferences: db.preferences.length });
      }
      case "POST /api/adapter/merge": {
        if (await Bun.file(join(evalsDir, "safety", "gate.json")).exists()) { // gate configured = promotion needs a passing safety result
          const g = gateCheck((await loadDb(dbPath)).results.filter((r) => r.ckpt === `adapter:${body.adapter}`), { ...DEFAULT_GATE, ...(await Bun.file(join(evalsDir, "safety", "gate.json")).json()) });
          if (!g.pass) throw new Error(`release gate blocked: ${g.failures.join("; ")}`);
        }
        if (!/^[\w.-]+$/.test(body.name)) throw new Error("name: letters, digits, . _ -");
        const { model, tokenizer } = await modelFor(`adapter:${body.adapter}`), merged = mergeLora(model);
        await saveCheckpoint(join(baseDir, `${body.name}.ckpt`), merged, 0, { tokenizer, mergedFrom: body.adapter });
        return json({ base: body.name });
      }
      case "POST /api/adapter/import": {
        mkdirSync(adaptersDir, { recursive: true });
        const name = String(body.path).split(/[\\/]/).pop()!.replace(/\.adapter$/, "");
        await readAdapter(body.path); // must parse
        copyFileSync(body.path, join(adaptersDir, `${name}.adapter`));
        return json({ name });
      }
      case "GET /api/model/download": { // export a model file as it is on disk (a trained run, a base model or an adapter)
        const name = String(q.get("name") ?? ""), kind = q.get("kind");
        if (!/^[\w.-]+$/.test(name) || (kind !== "run" && kind !== "base" && kind !== "adapter")) throw new Error("bad model name or kind");
        const file = kind === "adapter" ? join(adaptersDir, `${name}.adapter`) : kind === "base" ? join(baseDir, `${name}.ckpt`) : join(runsDir, `${name}.ckpt`);
        if (!existsSync(file)) throw new Error("no such model");
        return new Response(Bun.file(file), { headers: { "content-disposition": `attachment; filename="${name}${kind === "adapter" ? ".adapter" : ".ckpt"}"` } });
      }
      case "GET /api/adapter/download": {
        const name = q.get("name")!;
        if (!/^[\w.-]+$/.test(name)) throw new Error("bad name");
        return new Response(Bun.file(join(adaptersDir, `${name}.adapter`)), { headers: { "content-disposition": `attachment; filename="${name}.adapter"` } });
      }
      case "GET /api/perf": return json({ live: perfLive(), runs: await jsonOr<unknown[]>(perfPath, []) });
      case "DELETE /api/perf/run": { // drop one recorded run, identified by its timestamp
        const at = +String(q.get("at")), runs = await jsonOr<{ at: number }[]>(perfPath, []), left = runs.filter((r) => r.at !== at);
        if (left.length === runs.length) throw new Error("no such run");
        await Bun.write(perfPath, JSON.stringify(left)); return json({ ok: true });
      }
      case "POST /api/perf/micro": return json({ matmul: matmulBench(), ops: opBench(), backends: backends().map((be) => ({ id: be.id, matmul: matmulBench(be, [128, 256]) })) });
      case "POST /api/quantize": {
        if (!/^[\w.-]+$/.test(body.name)) throw new Error("name: letters, digits, . _ -");
        mkdirSync(baseDir, { recursive: true });
        const src = ckptFile(String(body.model)), dst = join(baseDir, `${body.name}.ckpt`);
        await quantizeCheckpoint(src, dst);
        return json({ from: Bun.file(src).size, to: Bun.file(dst).size });
      }
      case "GET /api/parallel": { // what the alignment filters keep and drop for a parallel source
        const cfg = (await loadWorkspace(workspacePath)).sources.find((s) => s.id === q.get("source"));
        if (cfg?.kind !== "parallel") throw new Error("pick a parallel source");
        const all = await loadPairs(cfg.path), { kept, dropped } = filterPairs(all, { license: cfg.license, origin: cfg.origin });
        const reasons: Record<string, number> = {};
        for (const d of dropped) reasons[d.reason.replace(/[\d.]+/g, "#")] = (reasons[d.reason.replace(/[\d.]+/g, "#")] ?? 0) + 1;
        return json({ total: all.length, kept: kept.length, reasons, dropped: dropped.slice(0, 30), sample: kept.slice(0, 5) });
      }
      case "POST /api/parallel/tasks": { // write translation + retrieval eval tasks from a parallel source's kept pairs
        const cfg = (await loadWorkspace(workspacePath)).sources.find((s) => s.id === body.source);
        if (cfg?.kind !== "parallel") throw new Error("pick a parallel source");
        const { kept } = filterPairs(await loadPairs(cfg.path), { license: cfg.license, origin: cfg.origin });
        if (kept.length < 3) throw new Error("need at least 3 good pairs");
        const t = pairTasks(kept, +body.n || 50);
        mkdirSync(evalsDir, { recursive: true });
        for (const [k, items] of Object.entries(t)) await Bun.write(join(evalsDir, `${body.source}-${k}.jsonl`), items.map((i) => JSON.stringify(i)).join("\n") + "\n");
        return json({ written: [`${body.source}-translation`, `${body.source}-retrieval`], items: t.translation.length });
      }
      case "GET /api/ratios": { // target vs realized language shares of a mixture, measured over real batches
        const w = await loadWorkspace(workspacePath), mix = w.mixtures.find((m) => m.id === q.get("mixture"));
        if (!mix) throw new Error("unknown mixture");
        await ensureTokenizers(w.tokenizers);
        const d = await makeBatcher(w.sources, mix, { ctx: 8, B: 4, seed: 7 });
        for (let i = 0; i < Math.min(2000, +(q.get("batches") ?? 300)); i++) d.next();
        return json({ targets: mix.targets ?? null, realized: d.realized() });
      }
      case "GET /api/quality": return json(runQuality());
      case "GET /api/backends": return json(backends().map((be) => be.id));
      case "GET /api/perf/trace": return new Response(JSON.stringify(chromeTrace(bench.spans)), { headers: { "content-type": "application/json", "content-disposition": 'attachment; filename="jabuti-trace.json"' } });
      case "POST /api/sim": {
        const n = Math.min(64, Math.max(1, +body.peers || 8)), job = demoJob({ steps: Math.min(200, +body.steps || 12), ...syncOpts(body) });
        const profile = { latencyMs: +body.latency || 0, jitterMs: +body.jitter || 0, dropRate: +body.drop || 0 };
        const peers = Array.from({ length: n }, (_, i) => peer(profile)), t = +body.timeout || 300;
        const report = await simulate({ job, strategy: body.strategy, peers, timeoutMs: t, tree: Math.min(16, +body.tree || 0) });
        const faulty = profile.dropRate > 0, control = faulty ? await simulate({ job, strategy: body.strategy, peers: peers.map(() => peer({ latencyMs: profile.latencyMs, jitterMs: profile.jitterMs })), timeoutMs: t, tree: Math.min(16, +body.tree || 0) }) : null;
        const fin = (x: number) => (Number.isFinite(x) ? x : null); // NaN is not JSON
        const slim = (r: typeof report) => ({ ...r, finalLoss: fin(r.finalLoss), history: r.history.map((h) => ({ step: h.step, loss: fin(h.loss) })) });
        return json({ report: slim(report), control: control && slim(control) });
      }
      case "POST /api/sim/scaling": {
        const counts = (body.counts as number[]).map((x) => Math.min(64, +x)).filter(Boolean);
        return json(await scaling({ job: demoJob({ steps: Math.min(100, +body.steps || 8), ...syncOpts(body) }), strategy: body.strategy, counts, profile: { latencyMs: +body.latency || 0 } }));
      }
      case "POST /api/gossip/start": {
        const names = (body.groups as string[] | undefined)?.length ? body.groups as string[] : ["abc", "xyz"];
        swarm = await Swarm.create({ groups: names.map((name) => ({ name, text: (GROUP_TEXT[name] ?? `${name} `).repeat(80) })), peers: Math.min(32, Math.max(2, +body.peers || 6)), model: { ctx: 16, dim: +body.dim || 16, heads: 2, layers: 1 }, lr: +body.lr || 1e-2, local: +body.local || 1, topology: body.topology === "ring" ? "ring" : "random", dropRate: +body.drop || 0, publishEvery: +body.publishEvery || 0, store });
        seenPub = 0;
        return json(swarmState());
      }
      case "POST /api/gossip/run": {
        if (!swarm) throw new Error("start a swarm first");
        for (let i = 0; i < Math.min(100, +body.rounds || 1); i++) await swarm.step();
        for (const p of swarm.published.slice(seenPub)) await registry(p.ref, { name: `swarm-${p.step}`, kind: "base" });
        seenPub = swarm.published.length;
        return json(swarmState());
      }
      case "POST /api/gossip/peer": {
        if (!swarm) throw new Error("start a swarm first");
        if (body.action === "add") await swarm.addPeer(String(body.group || swarm.o.groups[0]!.name));
        else swarm.remove(String(body.id));
        return json(swarmState());
      }
      case "GET /api/gossip": return json(swarmState() ?? { peers: [] });
      case "GET /api/chunks": {
        const peers = await jsonOr<string[]>(peersPath, []), refs = await registry(), out = [];
        for (const [ref, m] of Object.entries(refs)) {
          const man = await readManifest(store, ref);
          if (!man) continue;
          const seeders = (await Promise.all(peers.map(async (p) => { try { const s = await (await fetch(`${p}/refs/${ref}/status`, { signal: AbortSignal.timeout(1500) })).json() as { complete: boolean }; return s.complete ? p : null; } catch { return null; } }))).filter(Boolean);
          out.push({ ref, ...m, size: man.files.reduce((n, f) => n + f.size, 0), chunks: new Set(man.files.flatMap((f) => f.chunks)).size, seeders });
        }
        return json({ peers, refs: out, downloads: [...downloads.values()], self: self() });
      }
      case "PUT /api/chunks/peers": await Bun.write(peersPath, JSON.stringify((body.peers as string[]).map((p) => p.trim().replace(/\/$/, "")).filter(Boolean))); return json({ ok: true });
      case "POST /api/chunks/publish": {
        const w = await loadWorkspace(workspacePath), kind = body.kind as Kind, name = String(body.name);
        if (!/^[\w.-]+$/.test(name)) throw new Error("name: letters, digits, . _ -");
        const src = kind === "base" ? ckptFile(`base:${name}`) : kind === "adapter" ? join(adaptersDir, `${name}.adapter`) : (() => { const x = w.sources.find((s) => s.id === name); if (!x || x.kind !== "folder") throw new Error("pick a folder source"); return x.path; })();
        const file = kind === "base" ? `${name}.ckpt` : kind === "adapter" ? `${name}.adapter` : name, { ref } = await addPath(store, src, file, kind);
        await registry(ref, { name, kind });
        return json({ ref });
      }
      case "POST /api/chunks/fetch": {
        const ref = String(body.ref), peers = body.peers?.length ? body.peers : await jsonOr<string[]>(peersPath, []), d = { ref, status: "running", done: 0, total: 0, bytes: 0, fromPeer: {} as Record<string, number>, error: undefined as string | undefined };
        downloads.set(ref, d);
        (async () => {
          const { manifest } = await fetchRef(store, ref, peers, { onProgress: (p) => Object.assign(d, p) });
          const dest = manifest.kind === "base" ? baseDir : manifest.kind === "adapter" ? adaptersDir : join(root, "datasets", manifest.name);
          await materialize(store, manifest, dest);
          if (manifest.kind === "dataset") {
            const w = await loadWorkspace(workspacePath);
            w.sources = [...w.sources.filter((x) => x.id !== manifest.name), { id: manifest.name, kind: "folder", modality: "text", path: dest }];
            await saveWorkspace(workspacePath, w);
          }
          await registry(ref, { name: manifest.kind === "dataset" ? manifest.name : manifest.files[0]!.path.replace(/\.(ckpt|adapter)$/, ""), kind: manifest.kind });
          d.status = "done";
        })().catch((e) => { d.status = "error"; d.error = String(e.message ?? e); });
        return json({ ok: true });
      }
      case "POST /api/train": await startJob(body); return json({ ok: true });
      case "POST /api/stop": killWorkers(); job = null; return json({ ok: true });
      case "GET /api/job":
        return json(job && { step: job.c.step, steps: job.c.job.steps, done: job.c.done, workers: job.c.workers.size, strategy: job.strategy, history: job.c.history.map((h) => h.loss), tokenizer: job.tokenizer, privacy: job.c.job.privacy ? { ...job.c.job.privacy, epsilon: job.c.accountant.epsilon, rounds: job.c.accountant.rounds, delta: job.c.accountant.delta } : null, port: server.port });
      case "POST /api/generate": {
        const m = body.model || body.base ? await modelFor(body.model ?? `base:${body.base}`) : null, model = m?.model ?? job?.c.model ?? (await modelFor("latest")).model, t = get(m?.tokenizer ?? body.tokenizer ?? job?.tokenizer ?? "text/bytes");
        // body.parts = text and image/audio pieces in order (base64 files): media is tokenized with image/patch or audio/mulaw in front of the text that follows it
        const media = (kind: string, data: string) => {
          const mt = get(kind === "image" ? "image/patch" : kind === "audio" ? "audio/mulaw" : "");
          if (mt.vocabSize > model.cfg.vocab) throw new Error(`this model cannot read ${kind}: its vocabulary (${model.cfg.vocab}) is smaller than ${mt.id} (${mt.vocabSize}). Train it on a mixture that includes ${kind}.`);
          return mt.encode(new Uint8Array(Buffer.from(String(data), "base64")));
        };
        const pieces: Int32Array[] = Array.isArray(body.parts) ? body.parts.slice(0, 64).map((p: any) => (typeof p.text === "string" ? t.encode(p.text) : media(String(p.kind), p.data))) : [t.encode(body.prompt)];
        const ids = new Int32Array(pieces.reduce((n, p) => n + p.length, 0));
        pieces.reduce((o, p) => (ids.set(p, o), o + p.length), 0);
        const t0 = performance.now(), out = generate(model, ids, { n: +body.n, temperature: +body.temperature, topK: body.topK == null ? 40 : Math.max(0, Math.floor(+body.topK)), ...(body.seed != null && { seed: Math.floor(+body.seed) }) });
        return json({ text: t.decode(out), promptTokens: ids.length, ctx: model.cfg.ctx, ms: Math.round(performance.now() - t0) });
      }
    }
    return json({ error: "not found" }, 404);
  };

  const websocket = { message: (ws: Bun.ServerWebSocket<undefined>, d: string | Buffer) => job?.ws.websocket.message(ws, d) };
  /** The whole HTTP surface. `s` (the listening server) is needed only for the /ws upgrade; hosts like apps/server pass their own. */
  const handle = async (req: Request, s?: Bun.Server<undefined>) => {
    {
      const path = new URL(req.url).pathname;
      if (s && job?.ws.upgrade(req, s)) return undefined;
      const r = await job?.http(req);
      if (r) return r;
      const sr = await seed(req);
      if (sr) return sr;
      if (path.startsWith("/api/")) return api(req, path).catch((e) => json({ error: String(e.message ?? e) }, 400));
      return json({ error: "not found" }, 404); // API only: the UI lives in apps/studio
    }
  };
  const server: Bun.Server<undefined> = Bun.serve({ port, hostname: bindHost, websocket, fetch: handle }); // loopback unless you pass host
  return { server, handle, websocket, stop: () => { killWorkers(); server.stop(true); } };
};
