import { cliCommand } from "./self.ts";
import type { Caller } from "./features/mcp/domain/studio-tools.ts";
import { addPath, chunkRoutes, ChunkStore, type Kind } from "./features/chunks/index.ts";
import { joinHeaders, makeAuth } from "./features/auth/index.ts";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { cleanCopy, loadWorkspace, openSource, resolveMixture } from "./features/datasets/index.ts";
import { T } from "./features/onboarding/index.ts";
import { asynchronous, Coordinator, httpHandler, sync, wsRoutes, type JobConfig } from "./features/distributed/index.ts";
import { loadDb, loadTasks, record, runCodeTask, runTask, saveDb } from "./features/evals/index.ts";
import * as ann from "./features/annotations/index.ts";
import { Swarm } from "./features/gossip/index.ts";
import { checkSource, defaultPolicy, type DeletionRequest, type Manifest, type Policy } from "./features/governance/index.ts";
import { type HfJob } from "./features/datasets/io/huggingface.ts";
import { openDb } from "./features/db/index.ts";
import { report, summarize } from "./features/telemetry/index.ts";
import { mcpPool, type McpServer } from "./features/mcp/io/client.ts";
import { bench, bottleneck } from "./features/bench/index.ts";
import { applyAdapter, getWeights, readAdapter, saveAdapter, type GPT, widen } from "./features/model/index.ts";
import { ensureTokenizers, get } from "./features/tokenizers/index.ts";
import { backends, registerCuda, registerNative, useBackend } from "./features/tensor/index.ts";
import { loadCheckpoint, saveCheckpoint } from "./features/training/index.ts";
import { levelOf, levelSteps } from "./features/training/helpers/levels.ts";
import { loadPaused, removePaused, savePaused, type PausedRun } from "./features/training/io/paused.ts";

/** Latent attention sizes for a model `dim` wide: keys and values share a latent about half the width (the query bottleneck is off: it saves no decoding cache and measured worse early), in steps the GPU tiles like. */
export const defaultMla = (dim: number) => {
  const g = dim >= 256 ? 32 : 8,
    at = (f: number) => Math.max(8, Math.round((dim * f) / g) * g);
  return { kvRank: at(0.5), qRank: 0 };
};
export const json = (x: unknown, status = 200) => Response.json(x, { status });

/** JSON API. Also hosts the coordinator of the running job, so external workers can join the same port. */

export const makeContext = ({ workspacePath, ckptPath }: { workspacePath: string; ckptPath: string }) => {
  const st = {
    job: null as {
      c: Coordinator;
      http: ReturnType<typeof httpHandler>;
      ws: ReturnType<typeof wsRoutes>;
      procs: Bun.Subprocess[];
      tokenizer: string;
      strategy: string;
      id: string;
      level: () => ReturnType<typeof levelOf>;
      pauseAtLevelEnd: boolean;
      /** write the run's state to disk, stop its workers and forget it; `resumeJob` brings it back */
      pause: () => Promise<void>;
      /** delete the saved state: the run was thrown away */
      discard: () => Promise<void>;
    } | null,
    joined: null as { url: string; key?: string; procs: Bun.Subprocess[] } | null,
    swarm: null as Swarm | null,
    seenPub: 0,
    server: undefined as Bun.Server<undefined> | undefined,
  };
  const root = dirname(ckptPath),
    baseDir = join(root, "base"),
    runsDir = join(root, "runs"),
    evalsDir = join(root, "evals"),
    pausedDir = join(root, "paused"),
    dbPath = join(evalsDir, "results.json");
  registerCuda(); // lists the NVIDIA GPU as a backend when there is one
  if (registerNative()) useBackend("native"); // and the Rust CPU kernels, when built: replies and evals run here, and plain JS takes seconds per token on a full window
  process.env.JABUTI_TOKENS ??= join(root, "token-cache"); // tokenized sources are cached here, and the worker processes spawned later inherit it
  let sqlite: ReturnType<typeof openDb> | undefined;
  const hfJobs = new Map<string, HfJob>();
  const kv = () => (sqlite ??= openDb(join(root, "jabuti.db")));
  const accounts = makeAuth(kv);
  /** Things the user should hear about (an import failed or finished). Kept in the database so they survive a restart; newest first, at most 100. */
  type Notification = {
    id: string;
    level: "error" | "success" | "info";
    title: string;
    detail?: string;
    to: string;
    /** the import job this is about, so the page can offer a retry */ job?: string;
    at: number;
    read: boolean;
  };
  const notifications = (): Notification[] => {
    try {
      return JSON.parse(kv().get("notifications") ?? "[]");
    } catch {
      return [];
    }
  };
  const saveNotifications = (l: Notification[]) => kv().set("notifications", JSON.stringify(l.slice(0, 100)));
  const notify = (level: Notification["level"], title: string, to: string, detail?: string, job?: string) =>
    saveNotifications([{ id: crypto.randomUUID().slice(0, 8), level, title, to, ...(detail ? { detail } : {}), ...(job ? { job } : {}), at: Date.now(), read: false }, ...notifications()]);
  // Imports are in-memory jobs. Remember which ones are unfinished, so after a restart they show up as interrupted (and in the notifications) instead of vanishing.
  type OpenJob = Pick<HfJob, "id" | "kind" | "name" | "dataset" | "startedAt">;
  const openJobs = (): OpenJob[] => {
    try {
      return JSON.parse(kv().get("jobs.open") ?? "[]");
    } catch {
      return [];
    }
  };
  const trackJob = (j: HfJob) =>
    kv().set("jobs.open", JSON.stringify([...openJobs().filter((x) => x.id !== j.id), { id: j.id, kind: j.kind, name: j.name, dataset: j.dataset, startedAt: j.startedAt }]));
  const untrackJob = (id: string) => kv().set("jobs.open", JSON.stringify(openJobs().filter((x) => x.id !== id)));
  for (const j of openJobs()) {
    hfJobs.set(j.id, {
      ...j,
      state: "failed",
      rows: 0,
      shards: 0,
      bytes: 0,
      filesDone: 0,
      filesTotal: 1,
      column: "",
      cancel: false,
      error: "The server stopped while this was running. Start it again.",
    });
    notify("error", `Import of "${j.name}" was interrupted`, j.kind === "model" ? "/models" : "/datasets", "The server stopped while it was running. Start it again.", j.id);
  }
  kv().set("jobs.open", "[]");
  const pool = mcpPool(),
    MASK = "•••";
  const mcpServers = (): McpServer[] => {
    try {
      return JSON.parse(kv().get("mcp.servers") ?? "[]");
    } catch {
      return [];
    }
  };
  const masked = (o?: Record<string, string>) => (o ? Object.fromEntries(Object.keys(o).map((k) => [k, MASK])) : undefined);
  const keepSecrets = (now: Record<string, string> | undefined, was: Record<string, string> | undefined) =>
    now ? Object.fromEntries(Object.entries(now).map(([k, v]) => [k, v === MASK ? (was?.[k] ?? "") : String(v)])) : undefined;
  const openrouter = () => ({ apiKey: kv().get("openrouter.key") ?? "", model: kv().get("openrouter.model") ?? "" });
  const govDir = join(root, "governance"),
    jsonOr = async <T>(p: string, d: T): Promise<T> => ((await Bun.file(p).exists()) ? await Bun.file(p).json() : d);
  const policyOf = () => jsonOr<Policy>(join(govDir, "policy.json"), defaultPolicy),
    requestsOf = () => jsonOr<DeletionRequest[]>(join(govDir, "requests.json"), []);
  const manifestOf = (src: string) => jsonOr<Manifest | null>(join(govDir, "manifests", `${src}.json`), null);
  const annPath = join(root, "annotations", "db.json"),
    withAnn = async (fn: (db: ann.Db) => unknown) => {
      const db = await ann.loadDb(annPath),
        r = await fn(db);
      await ann.saveDb(annPath, db);
      return r;
    };
  const syncOpts = (b: any) => ({
    ...(b.backend && b.backend !== "cpu" ? { backend: String(b.backend) } : {}),
    ...(+b.clip > 0 || b.secure
      ? {
          privacy: {
            clip: +b.clip || 1,
            ...(+b.noise > 0 ? { noise: +b.noise, expected: Math.max(1, +b.workers || +b.peers || 1) } : {}),
            ...(+b.maxEps > 0 ? { maxEpsilon: +b.maxEps } : {}),
            ...(b.secure ? { secure: true } : {}),
          },
        }
      : {}),
    ...(b.aggregator && b.aggregator !== "mean" ? { aggregator: String(b.aggregator) } : {}),
    ...(+b.replicas > 1 ? { replicas: +b.replicas } : {}),
    ...(b.codec && b.codec !== "f32" ? { codec: String(b.codec) } : {}),
    ...(+b.localSteps > 1 ? { diloco: { localSteps: +b.localSteps, outerLr: +b.outerLr || 0.7, outerMomentum: b.outerMomentum === undefined ? 0.9 : +b.outerMomentum } } : {}),
  });
  const store = new ChunkStore(join(root, "chunks")),
    seed = chunkRoutes(store),
    refsPath = join(root, "chunks-refs.json"),
    peersPath = join(root, "peers.json");
  const downloads = new Map<string, { ref: string; status: string; done: number; total: number; bytes: number; fromPeer: Record<string, number>; error?: string }>();
  const registry = async (ref?: string, meta?: { name: string; kind: Kind }) => {
    const r = await jsonOr<Record<string, { name: string; kind: Kind }>>(refsPath, {});
    if (ref && meta) {
      r[ref] = meta;
      await Bun.write(refsPath, JSON.stringify(r));
    }
    return r;
  };
  const self = () => `http://localhost:${st.server!.port}`;
  const GROUP_TEXT: Record<string, string> = { abc: "abcabcabc ", xyz: "xyzxyzxyz ", hello: "hello hello " };
  const swarmState = () =>
    st.swarm && {
      round: st.swarm.round,
      groups: st.swarm.o.groups.map((g) => g.name),
      history: st.swarm.history.slice(-300),
      peers: [...st.swarm.peers.values()].map((p) => ({ id: p.id, group: p.group, loss: Number.isFinite(p.loss) ? p.loss : null, alive: p.alive, partner: p.partner })),
      edges: st.swarm.edges,
      published: st.swarm.published,
    };
  const perfPath = join(root, "perf", "runs.json");
  const perfLive = () => {
    if (!st.job) return null;
    const c = st.job.c,
      elapsed = (Date.now() - c.startedAt) / 1000,
      workers = [...c.workerStats].map(([id, st]) => ({ ...st, id }) as Record<string, number | string>);
    const phases: Record<string, { sum: number }> = {};
    for (const w of workers) for (const [k, v] of Object.entries(w)) if (k !== "id" && k !== "tokens") (phases[k] ??= { sum: 0 }).sum += Number(v);
    const snap = bench.snapshot(),
      tokens = workers.reduce((n, w) => n + Number(w.tokens ?? 0), 0),
      pushes = snap.counters["net.pushes"] ?? 0;
    return {
      step: c.step,
      elapsed,
      tokensPerSec: tokens / Math.max(1e-9, elapsed),
      stepMs: c.step ? (elapsed * 1000) / c.step : 0,
      workers,
      report: bottleneck(phases),
      coordinator: snap.phases,
      staleness: snap.stats.staleness ?? null,
      compression: snap.stats.compression ?? null,
      bytes: { in: snap.counters["net.bytes.in"] ?? 0, out: snap.counters["net.bytes.out"] ?? 0 },
      dropRate: pushes ? (snap.counters["net.dropped"] ?? 0) / pushes : 0,
      memory: snap.memory,
    };
  };
  const recordPerf = async (label: string) => {
    const p = perfLive();
    if (!p || !st.job) return;
    const runs = await jsonOr<unknown[]>(perfPath, []);
    runs.push({
      label,
      at: Date.now(),
      strategy: st.job.strategy,
      workers: p.workers.length,
      steps: p.step,
      tokensPerSec: p.tokensPerSec,
      stepMs: p.stepMs,
      verdict: p.report.verdict,
      share: p.report.share,
      dropRate: p.dropRate,
      bytes: p.bytes,
    });
    await Bun.write(perfPath, JSON.stringify(runs.slice(-50)));
  };
  const names = (d: string) => {
    try {
      return readdirSync(d)
        .filter((f) => f.endsWith(".ckpt"))
        .map((f) => f.slice(0, -5));
    } catch {
      return [];
    }
  };
  const adaptersDir = join(root, "adapters");
  const adapterNames = () => {
    try {
      return readdirSync(adaptersDir)
        .filter((f) => f.endsWith(".adapter"))
        .map((f) => ({ name: f.slice(0, -8), bytes: statSync(join(adaptersDir, f)).size }));
    } catch {
      return [];
    }
  };
  const ckptFile = (n: string) => (n === "latest" ? ckptPath : n.startsWith("base:") ? join(baseDir, `${n.slice(5)}.ckpt`) : join(runsDir, `${n.slice(4)}.ckpt`));
  const modelFor = async (name: string): Promise<{ model: GPT; tokenizer: string }> => {
    // the run in progress, as it is right now; generation works on a copy of its weights
    if (name === "training") {
      if (!st.job || st.job.c.done) throw new Error("no training run in progress: choose another model");
      return { model: st.job.c.model, tokenizer: st.job.tokenizer };
    }
    if (name?.startsWith("adapter:")) {
      const p = join(adaptersDir, `${name.slice(8)}.adapter`),
        { head } = await readAdapter(p),
        base = await loadCheckpoint(ckptFile(String(head.base)));
      return { model: await applyAdapter(p, base.model), tokenizer: String(head.tokenizer ?? "text/bytes") };
    }
    if (!existsSync(ckptFile(name || "latest"))) throw new Error(!name || name === "latest" ? "no trained model yet: train one first" : `the model ${name} no longer exists: choose another one`);
    const c = (await loadCheckpoint(ckptFile(name || "latest"))) as Awaited<ReturnType<typeof loadCheckpoint>> & Record<string, unknown>;
    return { model: c.model, tokenizer: String(c.tokenizer ?? "text/bytes") };
  };
  const evalCkpt = async (name: string, limit = 200, heldout = false) => {
    const tasks = await loadTasks(evalsDir);
    if (!tasks.length) return 0;
    const m = await modelFor(name);
    await ensureTokenizers((await loadWorkspace(workspacePath)).tokenizers);
    const tok = get(m.tokenizer),
      db = await loadDb(dbPath);
    const hash = new Bun.CryptoHasher("sha256")
      .update(await Bun.file(ckptFile(name || "latest")).bytes())
      .digest("hex")
      .slice(0, 16); // results are tied to the exact weights
    for (const t of tasks) record(db, name, t.kind === "code" ? await runCodeTask(m.model, tok, t, Math.min(limit, 50), { heldout }) : runTask(m.model, tok, t, limit, { heldout }), hash);
    await saveDb(dbPath, db);
    return tasks.length;
  };
  /** Tokenize the mixture in a worker thread (checks the sources have enough text) and answer with its vocabulary size; the server stays responsive meanwhile. */
  const probeVocab = (job: unknown) =>
    new Promise<number>((resolve, reject) => {
      const wk = new Worker(new URL("./features/datasets/io/probe-worker.ts", import.meta.url));
      wk.onmessage = (e) => {
        wk.terminate();
        e.data.error ? reject(new Error(e.data.error)) : resolve(e.data.vocab);
      };
      wk.onerror = (e) => {
        wk.terminate();
        reject(new Error(e.message));
      };
      wk.postMessage(job);
    });
  const stopped = new WeakSet<object>(); // worker processes we killed on purpose, so their exit is not reported as a crash
  const killWorkers = () =>
    st.job?.procs.forEach((p) => {
      stopped.add(p);
      p.kill();
    });
  /** Score a finished run or adapter on the eval tasks; the user hears about it either way. */
  const autoEval = (name: string) =>
    evalCkpt(name).then(
      (n) => {
        if (n) notify("success", `Evaluation of ${name.split(":")[1]} finished`, "/evals", `${n} task(s) scored`);
      },
      (e) => notify("error", `Evaluation of ${name.split(":")[1]} failed`, "/evals", String(e.message ?? e)),
    );
  /** `n` worker processes training for `url`; the user hears about one that dies while `done()` is still false. */
  const spawnWorkers = (n: number, url: string, flag: "--local" | "--join", label: string, done: () => boolean, key?: string) => {
    const env = { ...process.env, JABUTI_CHUNKS: join(root, "worker-chunks"), JABUTI_CACHE: join(root, "worker-cache"), ...(key ? { JABUTI_JOIN_KEY: key } : {}) }; // workers keep their own store: assets reach them over the network
    return Array.from({ length: n }, () => {
      // not --aot: it re-checks the program on every start (2s against 0.2s), and a short run would end before all its workers joined
      const p = Bun.spawn([...cliCommand(), "worker", "--url", url, flag], { stdout: "ignore", stderr: "pipe", env });
      const stderr = new Response(p.stderr).text(); // read as it comes (a full pipe would block the worker); it says why a worker died
      void p.exited.then(async (code) => {
        if (!stopped.has(p) && !done() && code)
          notify("error", `A training worker stopped unexpectedly`, "/training", `${label} worker process exited with code ${code}: ${workerError(await stderr)}`);
      });
      return p;
    });
  };
  const leaveJob = () => {
    st.joined?.procs.forEach((p) => {
      stopped.add(p);
      p.kill();
    });
    st.joined = null;
  };
  /** Lend this machine to a run hosted by another server. */
  const joinJob = async (b: any) => {
    const raw = String(b.url ?? "")
        .trim()
        .replace(/\/+$/, ""),
      url = /^https?:\/\//.test(raw) ? raw : `http://${raw}`;
    const key = String(b.key ?? "").trim() || process.env.JABUTI_JOIN_KEY; // never this server's own generated key: the host is someone else
    const res = await fetch(`${url}/job`, { headers: joinHeaders(key), signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (res?.status === 401) throw new Error(`${url} refused the join key: ask its owner for the current one`);
    const peek = (res?.ok ? await res.json().catch(() => null) : null) as { steps?: number } | null;
    if (!peek?.steps) throw new Error(`no run to join at ${url}: check the address, and that a run is in progress there`);
    leaveJob();
    st.joined = { url, key, procs: spawnWorkers(Math.min(16, Math.max(1, Math.floor(+b.workers) || 1)), url, "--join", `Joined run at ${url}:`, () => false, key) };
  };
  const startJob = async (b: any, resume?: Awaited<ReturnType<typeof loadPaused>>) => {
    if (b.backend && !backends().some((x) => x.id === b.backend))
      throw new Error(
        b.backend === "cuda"
          ? "no NVIDIA GPU with a CUDA driver was found on this machine"
          : b.backend === "native" || b.backend === "native-fp8"
            ? "the native kernels are not built (run `bun run build:native`)"
            : `unknown backend ${b.backend}`,
      );
    if (st.job && !st.job.c.done) await st.job.pause(); // starting another run must not throw away the one in progress
    killWorkers();
    bench.reset();
    const w = await loadWorkspace(workspacePath),
      mix = resolveMixture(w.mixtures, String(b.mixture)); // nested mixtures worked out: training reads sources only
    await ensureTokenizers(w.tokenizers);
    const policy = await policyOf(),
      reqs = (await requestsOf()).filter((r) => r.status === "approved");
    const sampled = mix.entries.filter((e) => e.weight > 0 || (e.weightEnd ?? 0) > 0);
    const bad = sampled.flatMap((e) => {
      const src = w.sources.find((x) => x.id === e.source)!;
      return checkSource(policy, src).map((m) => `${src.id}: ${m}`);
    });
    if (bad.length) throw new Error(`blocked by data policy: ${bad.join("; ")}`);
    // "clean the data": PII is redacted (or dropped) and repeated paragraphs removed even where a source does not ask, and the shared files are rewritten to match
    w.sources = w.sources.map((x) => {
      const pii = x.pii ?? policy.pii;
      return { ...x, pii, exclude: reqs.filter((r) => r.source === x.id).map((r) => r.hash), ...(b.cleanData ? { pii: pii === "drop" ? pii : ("redact" as const), dedup: true } : {}) };
    });
    const ctx = +b.ctx,
      probe = { vocab: await probeVocab({ sources: w.sources, mixture: mix, tokenizers: w.tokenizers, ctx, cache: process.env.JABUTI_TOKENS }) };
    const rank = +b.rank || 0;
    // a new model gets rotary positions and latent attention unless the request says otherwise (rope: false, kvRank: 0); rotary needs an even head width
    const rope = b.rope === undefined ? (+b.dim / +b.heads) % 2 === 0 : !!b.rope,
      sizes = defaultMla(+b.dim),
      kvRank = b.kvRank === undefined ? sizes.kvRank : +b.kvRank,
      qRank = b.qRank === undefined ? sizes.qRank : +b.qRank;
    // a resumed run has its own weights, so it only needs the base back to put a LoRA adapter on
    // "run:<id>" continues from a finished run, a plain name from a base model
    const from = b.init && (String(b.init).startsWith("run:") ? String(b.init) : `base:${b.init}`);
    const base = from && (!resume || rank) ? await loadCheckpoint(ckptFile(from)) : null;
    if (rank && !base) throw new Error("LoRA needs a base model to adapt");
    if (resume && probe.vocab > resume.run.model.vocab) throw new Error("the mixture now needs a larger vocabulary than the paused model has: restore its tokenizer to resume");
    const model = resume
      ? { ...resume.run.model }
      : base
        ? { ...base.model.cfg, ...(rank ? { lora: { rank, alpha: +b.alpha || rank * 2, targets: ["q", "v", "w1", "w2"] as ("q" | "v" | "w1" | "w2")[] } } : {}) }
        : {
            vocab: probe.vocab,
            ctx,
            dim: +b.dim,
            heads: +b.heads,
            layers: +b.layers,
            ...(rope ? { rope: true } : {}),
            ...(+b.span ? { span: +b.span } : {}),
            ...(kvRank ? { mla: { kvRank, ...(qRank ? { qRank } : {}) } } : {}),
          };
    // low memory: recompute blocks and single heads in backward, and run the batch one sequence at a time (slower, but long windows fit small GPUs and RAM)
    const lean = !!(b.lowMem || b.idleMemory),
      micro = Math.floor(+b.microBatch) || (lean ? 1 : 0);
    const moe = !!(model as { moe?: unknown }).moe; // expert routing cannot be replayed block by block; heads, micro-batches and the loss slices still apply
    if (b.checkpointing || (lean && !moe)) Object.assign(model, { checkpoint: true });
    if (lean) Object.assign(model, { headCheckpoint: true, lossChunk: 1024 });
    if (micro) Object.assign(model, { microBatch: micro });
    // idle mode: lean while someone is at the machine, the settings asked for (without low memory) once it is idle
    if (b.idleMemory) Object.assign(model, { idleMemory: true, idleFast: { microBatch: Math.floor(+b.microBatch) || 0, checkpoint: !!b.checkpointing } });
    if (b.safeMemory || b.idleMemory) Object.assign(model, { safeMemory: true, ...(b.greedyMemory ? { greedyMemory: true } : {}) }); // step down when a step does not fit, rather than assuming everything up front
    if (base && ctx > model.ctx) {
      // training on from a model at a longer window than it has; an adapter has to fit its base as it is
      if (rank) throw new Error(`window ${ctx} > base model ctx ${model.ctx}: widen the base with a training run first`);
      base.model = widen(base.model, ctx);
      model.ctx = ctx;
    }
    const spec: JobConfig = {
      model,
      window: ctx,
      seed: 1 + (resume?.run.step ?? 0), // a resumed run draws new batches instead of repeating the first ones
      lr: +b.lr,
      steps: +b.steps,
      batch: +b.batch,
      sources: w.sources,
      mixture: mix,
      tokenizers: w.tokenizers,
      ...(rank ? { base: ckptFile(from) } : {}),
      ...syncOpts(b),
    };
    if (b.teacher) {
      const tp = ckptFile(`base:${b.teacher}`);
      if ((await loadCheckpoint(tp)).model.cfg.vocab !== model.vocab) throw new Error("teacher and student must share the vocabulary");
      spec.distill = { teacher: tp, alpha: Math.min(1, Math.max(0, b.alpha === undefined ? 0.5 : +b.alpha)), temp: +b.temp || 2 };
    }
    // inline text travels inside the job itself
    if (b.cleanData)
      spec.sources = await Promise.all(spec.sources.map(async (x) => (x.kind === "inline" ? { ...x, text: (await Array.fromAsync(openSource(x).samples(), (s) => String(s.raw))).join("") } : x)));
    const startedAt = Date.now(),
      usedSources = sampled.map((e) => e.source);
    const c = new Coordinator(spec, b.strategy === "async" ? asynchronous() : sync(), base && !rank ? getWeights(base.model) : undefined, rank ? base!.model : undefined);
    if (resume) {
      if (resume.snapshot.weights.length !== getWeights(c.model, true).length) throw new Error("the saved weights no longer fit this model");
      // the clock does not run while paused
      const gap = Date.now() - resume.run.savedAt;
      c.restore({ ...resume.snapshot, history: resume.snapshot.history.map((h) => ({ ...h, at: h.at + gap })) });
      c.startedAt = resume.run.startedAt + gap;
    }
    const tokenizer = mix.entries[0]!.tokenizer,
      label0 = mix.id;
    // every run can be joined from another machine: what it reads from this disk goes into the chunk store, so a joiner fetches it by hash.
    // Only when a joiner asks: hashing and copying gigabytes of data must not hold up the start of a run nobody joins.
    let sharing: Promise<void> | undefined;
    const publish = async () => {
      const put = async (path: string, name: string, kind: Kind) => (await addPath(store, path, name, kind)).ref;
      const share: NonNullable<JobConfig["share"]> = { sources: {}, tokenizers: {} };
      if (rank) share.base = await put(spec.base!, `${from.slice(from.indexOf(":") + 1)}.ckpt`, "base");
      if (spec.distill) share.teacher = await put(spec.distill.teacher, `${b.teacher}.ckpt`, "base");
      const putClean = async (x: Parameters<typeof cleanCopy>[0]) => {
        const dir = mkdtempSync(join(tmpdir(), "jabuti-clean-"));
        try {
          await cleanCopy(x, dir);
          return await put(dir, x.id, "dataset");
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      };
      for (const x of w.sources)
        if ((x.kind === "folder" || x.kind === "parallel") && sampled.some((e) => e.source === x.id)) share.sources[x.id] = b.cleanData ? await putClean(x) : await put(x.path, x.id, "dataset");
      for (const t of w.tokenizers ?? []) if (sampled.some((e) => e.tokenizer === t.id)) share.tokenizers[t.id] = await put(t.dir, t.id, "file");
      spec.share = share;
    };
    c.share = () =>
      (sharing ??= publish().catch((e) => {
        sharing = undefined;
        notify("error", `Sharing the data of ${mix.id} failed`, "/training", String((e as Error).message ?? e));
        throw e;
      }));
    const id = resume?.run.id ?? `${mix.id}-${Date.now().toString(36)}`;
    let size = resume?.run.levelSteps ?? 0,
      savedAt = Date.now(),
      writing = Promise.resolve();
    // saves and the delete run one after another, so an autosave cannot bring a finished or discarded run back
    const persist = () => {
      const snapshot = c.snapshot(),
        run: PausedRun = { id, body: b, model, step: c.step, steps: spec.steps, levelSteps: size, startedAt: c.startedAt, savedAt: (savedAt = Date.now()) };
      return (writing = writing.catch(() => {}).then(() => savePaused(pausedDir, run, snapshot)));
    };
    const discard = () =>
      (writing = writing
        .catch(() => {})
        .then(() => removePaused(pausedDir, id))
        .catch(() => {})); // never saved: nothing to remove
    const pause = async () => {
      await persist(); // if the disk is full this throws and the run keeps going
      killWorkers();
      st.job = null;
      notify("info", "Training paused", "/training", `${mix.id} at step ${c.step} of ${spec.steps}: resume it whenever you like`);
    };
    const checkpoint = () => {
      size ||= levelSteps(c.history);
      const ended = !!size && c.step % size === 0;
      if (ended) notify("success", `Level ${c.step / size} of ${Math.ceil(spec.steps / size)} done`, "/training", `${mix.id} saved at step ${c.step}`);
      const job = st.job?.c === c ? st.job : null;
      const saved = ended && job?.pauseAtLevelEnd ? job.pause() : ended || Date.now() - savedAt > 600_000 ? persist() : null;
      saved?.catch((e) => notify("error", `Saving the progress of ${mix.id} failed`, "/training", String((e as Error).message ?? e)));
    };
    // the weights with the lowest held-out loss, kept beside the final ones (and kept when the run is stopped)
    c.onBest = () => {
      const file = rank ? join(adaptersDir, `${id}-best.adapter`) : join(runsDir, `${id}-best.ckpt`),
        tmp = `${file}.${c.step}.tmp`;
      mkdirSync(rank ? adaptersDir : runsDir, { recursive: true });
      // both read the weights before their first await, so these are the measured ones
      (rank ? saveAdapter(tmp, c.model, { step: c.step, tokenizer, base: from }) : saveCheckpoint(tmp, c.model, c.step, { tokenizer }))
        .then(() => renameSync(tmp, file))
        .catch((e) => notify("error", `Saving the best model of ${mix.id} failed`, "/training", String((e as Error).message ?? e)));
    };
    c.onStep = async () => {
      if (!c.done) return checkpoint();
      const label = `${mix.id}${rank ? " (LoRA)" : ""}`;
      try {
        void report(accounts.sharesStats(), summarize(c, { tokenizer, strategy: b.strategy, resumed: !!base && !rank, local: procs.length })); // only when the owner opted in; not awaited
        await recordPerf(`${mix.id}${rank ? "+lora" : ""}`);
        mkdirSync(runsDir, { recursive: true }); // the loss curve next to the checkpoint, so it can be downloaded later: GET /api/run/loss?name=<id>
        await Bun.write(join(runsDir, `${id}.csv`), "step,loss,validation\n" + c.history.map((h) => `${h.step},${h.loss},${h.val ?? ""}`).join("\n") + "\n");
        mkdirSync(join(govDir, "lineage"), { recursive: true });
        await Bun.write(join(govDir, "lineage", `${id}.json`), JSON.stringify({ run: id, startedAt, sources: usedSources }));
        if (rank) {
          // adapters only: tiny file, base stays untouched
          await saveAdapter(join(adaptersDir, `${id}.adapter`), c.model, { step: c.step, tokenizer, base: from });
          await discard();
          notify("success", `Training of ${label} finished`, "/training", `${c.step} steps, adapter ${id} saved`);
          await autoEval(`adapter:${id}`);
          return;
        }
        await saveCheckpoint(ckptPath, c.model, c.step, { tokenizer });
        await saveCheckpoint(join(runsDir, `${id}.ckpt`), c.model, c.step, { tokenizer });
        await discard();
        notify("success", `Training of ${label} finished`, "/training", `${c.step} steps, run ${id} saved`);
        await autoEval(`run:${id}`);
      } catch (e) {
        notify("error", `Saving the result of ${label} failed`, "/training", String((e as Error).message ?? e));
      }
    };
    const procs = spawnWorkers(+b.workers, self(), "--local", label0, () => c.done, accounts.joinKey());
    st.job = {
      c,
      http: httpHandler(c),
      ws: wsRoutes(c),
      procs,
      tokenizer,
      strategy: b.strategy,
      id,
      level: () => levelOf(c.step, (size ||= levelSteps(c.history)), spec.steps),
      pauseAtLevelEnd: false,
      pause,
      discard,
    };
  };
  const resumeJob = async (id: string) => {
    if (st.job && !st.job.c.done) throw new Error("a run is already in progress: pause or stop it first");
    const saved = await loadPaused(pausedDir, id);
    await startJob(saved.run.body, saved);
  };
  return {
    accounts,
    trackJob,
    untrackJob,
    workspacePath,
    ckptPath,
    st,
    root,
    baseDir,
    runsDir,
    evalsDir,
    dbPath,
    sqlite,
    hfJobs,
    kv,
    notifications,
    saveNotifications,
    notify,
    stopped,
    pool,
    MASK,
    mcpServers,
    masked,
    keepSecrets,
    openrouter,
    govDir,
    jsonOr,
    policyOf,
    requestsOf,
    manifestOf,
    annPath,
    withAnn,
    syncOpts,
    store,
    seed,
    refsPath,
    peersPath,
    downloads,
    registry,
    self,
    GROUP_TEXT,
    swarmState,
    perfPath,
    perfLive,
    recordPerf,
    names,
    adaptersDir,
    adapterNames,
    ckptFile,
    modelFor,
    evalCkpt,
    killWorkers,
    startJob,
    resumeJob,
    pausedDir,
    joinJob,
    leaveJob,
    /** set by the server once its router exists: the JSON API called from inside, as the person who made a request (what the MCP tools use) */
    internal: { of: undefined as ((req: Request) => Caller) | undefined },
  };
};
/** The line of a dead worker's output that says what went wrong. */
export const workerError = (stderr: string) =>
  (stderr.match(/^.*(Error|error:|panic|out of memory).*$/m)?.[0] ?? stderr.trim().split("\n").at(-1) ?? "").trim().slice(0, 300) || "no error output (killed by the system? check free memory)";

export type Ctx = ReturnType<typeof makeContext>;
