import { addPath, chunkRoutes, ChunkStore, fetchRef, materialize, readManifest, type Kind } from "../chunks/index.ts";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describeSource, loadWorkspace, makeBatcher, openSource, saveWorkspace } from "../datasets/index.ts";
import { CATALOG as DRILLS, report as drillReport, runSuite as runDrills } from "../simulator/abuse-drills/index.ts";
import { allowedNow, defaultLimits, recommend, STEPS, T } from "../onboarding/index.ts";
import { analyze as abuseAnalyze, defaultRules, respond as abuseRespond, risk as abuseRisk } from "../identity/abuse/index.ts";
import { capacity, commitmentText, defaultSponsorPolicy, sharedRisk, type Health } from "../identity/sponsorship/index.ts";
import { defaultRep, DIMS, entitled, explain, profile as repProfile, qualifies, tier, type Evidence } from "../reputation/index.ts";
import { buildCard, buildDatasheet, cardBlockers, diffCards, hfFrontMatter, renderCard } from "../cards/index.ts";
import { checkLicences, releaseBlockers } from "../charter/index.ts";
import { NAT_PRESETS, simulateNet } from "../simulator/index.ts";
import { connect as natConnect, NATS } from "../network/index.ts";
import { estimate, loadTest, Pipeline } from "../root/index.ts";
import { actionFor, can, guardNode, loadKey, Quorum, Registry, verifyAudit, type NodeRec } from "../identity/index.ts";
import { asynchronous, Coordinator, httpHandler, sync, wsRoutes, type JobConfig } from "../distributed/index.ts";
import { demoJob, peer, scaling, simulate } from "../simulator/index.ts";
import { DEFAULT_GATE, compareToBase, gateCheck, goodRefusal, refused, loadDb, loadTasks, rate, record, runCodeTask, runTask, saveDb } from "../evals/index.ts";
import * as ann from "../annotations/index.ts";
import { filterPairs, loadPairs, PRESETS, pairTasks } from "../bilingual/index.ts";
import { runQuality } from "../quality/index.ts";
import { quantizeCheckpoint } from "../training/index.ts";
import { Swarm } from "../gossip/index.ts";
import { Ledger, verifyLedger, type LedgerEntry } from "../distributed/index.ts";
import { buildManifest, checkSource, defaultPolicy, drift, entryOf, loadIdentity, redact, scanText, verifyManifest, type DeletionRequest, type Manifest, type Policy } from "../governance/index.ts";
import { generate } from "../inference/index.ts";
import { backends } from "../tensor/index.ts";
import { bench, bottleneck, chromeTrace, matmulBench, opBench } from "../bench/index.ts";
import { applyAdapter, getWeights, loadGPT2, mergeLora, readAdapter, saveAdapter, withLora, type GPT } from "../model/index.ts";
import { BPE, compare, efficiency, ensureTokenizers, get, list, register, saveBPE, trainBPEWeighted, unregister } from "../tokenizers/index.ts";
import { loadCheckpoint, saveCheckpoint } from "../training/index.ts";

const cli = fileURLToPath(new URL("../cli.ts", import.meta.url));
const json = (x: unknown, status = 200) => Response.json(x, { status });

/** JSON API. Also hosts the coordinator of the running job, so external workers can join the same port. */
export const startServer = ({
  port = 3000,
  workspacePath = "data/workspace.json",
  ckptPath = "data/model.ckpt",
  auth = false,
  host,
  /** When false (default on localhost), LLM generation endpoints require authentication.
   * Set to true for local dev without auth, or when running behind a trusted reverse proxy.
   * Defaults to true only when binding to 127.0.0.1 without auth. */
  trustedEnv,
}: {
  port?: number;
  workspacePath?: string;
  ckptPath?: string;
  /** require signed identities (sessions for /api, signed pushes for workers) */
  auth?: boolean;
  /** bind address; default 127.0.0.1 unless auth is on (then 0.0.0.0) */
  host?: string;
  /** Allow unauthenticated generation on this host. Default: true only on 127.0.0.1 without auth. */
  trustedEnv?: boolean;
} = {}) => {
  const bindHost = host ?? (auth ? "0.0.0.0" : "127.0.0.1");
  const isTrusted = trustedEnv ?? (!auth && bindHost === "127.0.0.1");
  const idDir = join(dirname(ckptPath), "identity"), studioKeyPath = join(idDir, "key.json"), statePath = join(idDir, "state.json");
  let reg: Registry | undefined, quorum: Quorum | undefined, pipeline: Pipeline | undefined; // present when auth is on
  const evidence: Evidence[] = []; // ponytail: in memory; a signed ledger file is the next step
  if (auth) {
    mkdirSync(idDir, { recursive: true });
    const saved = (() => { try { return JSON.parse(readFileSync(statePath, "utf8")); } catch { return undefined; } })();
    reg = new Registry(saved, {}, (s) => writeFileSync(statePath, JSON.stringify(s)));
    quorum = new Quorum(reg);
    loadKey(studioKeyPath).then((k) => { pipeline = new Pipeline(k); if (!reg!.nodes.size) reg!.bootstrap(k.publicKey); }); // this studio's own key is the first root and signs releases
  }
  let job: { c: Coordinator; http: ReturnType<typeof httpHandler>; ws: ReturnType<typeof wsRoutes>; procs: Bun.Subprocess[]; tokenizer: string; strategy: string } | null = null;
  const root = dirname(ckptPath), baseDir = join(root, "base"), runsDir = join(root, "runs"), evalsDir = join(root, "evals"), dbPath = join(evalsDir, "results.json");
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
    peers: [...swarm.peers.values()].map((p) => ({ id: p.id, group: p.group, loss: Number.isFinite(p.loss) ? p.loss : null, alive: p.alive, partner: p.partner, key: p.identity.publicKey.slice(0, 12) })),
    edges: swarm.edges, published: swarm.published.map((x) => ({ ...x, publisher: x.publisher.slice(0, 12) })),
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
    const identity = await loadIdentity(join(govDir, "key.json"));
    const c = new Coordinator(spec, b.strategy === "async" ? asynchronous() : sync(), base && !rank ? getWeights(base.model) : undefined, rank ? base!.model : undefined);
    c.book.ledger = new Ledger(identity);
    const tokenizer = mix.entries[0]!.tokenizer;
    c.onStep = async () => {
      if (!c.done) return;
      await recordPerf(`${mix.id}${rank ? "+lora" : ""}`);
      const id = `${mix.id}-${Date.now().toString(36)}`;
      await c.book.ledger!.flush();
      await Bun.write(join(root, "ledgers", `${id}.json`), JSON.stringify({ publicKey: identity.publicKey, entries: c.book.ledger!.entries }));
      if (rank) { // adapters only: tiny file, base stays untouched
        await saveAdapter(join(adaptersDir, `${id}.adapter`), c.model, { step: c.step, tokenizer, base: `base:${b.init}` });
        await evalCkpt(`adapter:${id}`).catch((e) => console.error("auto-eval failed:", e));
        return;
      }
      await saveCheckpoint(ckptPath, c.model, c.step, { tokenizer });
      await saveCheckpoint(join(runsDir, `${id}.ckpt`), c.model, c.step, { tokenizer });
      await evalCkpt(`run:${id}`).catch((e) => console.error("auto-eval failed:", e));
    };
    const env = { ...process.env, ...(reg ? { JABUTI_KEY: studioKeyPath } : {}), JABUTI_CHUNKS: join(root, "worker-chunks"), JABUTI_CACHE: join(root, "worker-cache") }; // workers keep their own store: assets reach them over the network
    const procs = Array.from({ length: +b.workers }, () => Bun.spawn([process.execPath, cli, "worker", "--url", self()], { stdout: "ignore", stderr: "ignore", env }));
    const node = reg ? guardNode(c, reg) : c;
    job = { c, http: httpHandler(node), ws: wsRoutes(node), procs, tokenizer, strategy: b.strategy };
  };

  const api = async (req: Request, path: string, me?: NodeRec): Promise<Response> => {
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
      case "PUT /api/workspace": await saveWorkspace(workspacePath, body); return json({ ok: true });
      case "GET /api/describe": {
        const cfg = (await loadWorkspace(workspacePath)).sources.find((s) => s.id === q.get("source"));
        return cfg ? json(await describeSource(cfg, q.get("tokenizer")!)) : json({ error: "unknown source" }, 404);
      }
      case "POST /api/tokenize": {
        const t = get(body.tokenizer), ids = t.encode(body.text);
        return json({ ids: [...ids].slice(0, 500), count: ids.length });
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
      case "POST /api/tokenizer/efficiency": // tokens per character of each tokenizer on named snippets (PT, EN, code...)
        return json((body.ids as string[]).map((i) => ({ id: i, tokensPerChar: efficiency(get(i), body.texts as Record<string, string>) })));
      case "POST /api/tokenizer/compare":
        return json(compare(body.text, (body.ids as string[]).map((i) => get(i))));
      case "GET /api/evals": {
        const db = await loadDb(dbPath);
        return json({ tasks: (await loadTasks(evalsDir)).map((t) => ({ id: t.id, kind: t.kind, family: t.family, n: t.items.length, rejected: t.rejected })), results: db.results, queue: db.outputs.filter((o) => o.rating === undefined).slice(0, 10) });
      }
      case "POST /api/auth/challenge": return json({ nonce: reg!.challenge() });
      case "POST /api/auth/login": return json({ token: await reg!.login(body.node, body.nonce, body.sig) });
      case "POST /api/auth/join": { const n = await reg!.join(body.token, body.publicKey, body.sig); return json({ id: n.id, role: n.role }); }
      case "POST /api/auth/invite": return json({ token: reg!.invite(me!.id, body.role ?? "receiver", { ttlMs: body.ttlMs, uses: body.uses }) }); // the registry checks the grant rules (strictly below own level, policy, limits)
      case "POST /api/auth/reparent": reg!.reparent(body.node, body.to, me!.id); return json({ ok: true });
      case "PUT /api/auth/policy": // critical: needs k roots once a quorum above 1 is configured
        if (quorum!.isCritical("policy.set")) return json({ proposal: quorum!.propose(me!.id, "policy.set", { policy: body }) });
        reg!.policy = { ...reg!.policy, ...body }; reg!.audit.append("policy", body, me!.id); return json({ policy: reg!.policy });
      case "GET /api/auth/proposals": return json({ k: quorum!.policy.k, roots: reg!.roots().map((r) => r.id), proposals: quorum!.proposals.map((p) => quorum!.get(p.id)) });
      case "POST /api/auth/propose": return json({ proposal: quorum!.propose(me!.id, body.action, body.params ?? {}) });
      case "POST /api/auth/vote": // detached signature when given (cli vote); otherwise the authenticated session vouches for the vote (attested)
        return json({ proposal: await quorum!.vote(body.id, me!.id, body.approve !== false, body.sig ?? "session", !body.sig) });
      case "GET /api/onboarding/steps": { const l = q.get("lang") === "pt" ? "pt" : "en"; return json(STEPS.map((s) => ({ step: s, text: T[s]![l] }))); }
      case "POST /api/onboarding/recommend": return json({ ...recommend(body.hw, body.net), texts: Object.fromEntries(["en", "pt"].map((l) => [l, recommend(body.hw, body.net).notes.map((k) => T[k]![l as "en"])])) });
      case "POST /api/onboarding/schedule": return json(allowedNow({ ...defaultLimits, ...(body.limits ?? {}) }, body.ctx));
      case "GET /api/drills": return json(DRILLS.map((s) => ({ id: s.id, kind: s.kind, title: s.title, params: s.params, expect: s.expect, gaps: s.gaps })));
      case "POST /api/drills/run": { const rs = await runDrills(body.ids, body.seeds ?? [1]); return json({ results: rs, md: { en: drillReport(rs, "en"), pt: drillReport(rs, "pt") } }); }
      case "POST /api/abuse/analyze": { const now = +body.now || Date.now(), flags = abuseAnalyze(body.events ?? [], { ...defaultRules, ...(body.rules ?? {}) }, now, { sharedNets: new Set(body.sharedNets ?? []) }); return json({ flags, risk: Object.fromEntries(abuseRisk(flags)), actions: await abuseRespond(flags, now) }); }
      case "GET /api/sponsor/home": { // sponsor-facing summary: capacity with its inputs, invitee health, commitment text in both languages
        const node = q.get("node") ?? me?.id ?? "", n = reg?.node(node); if (!n) return json({ error: "unknown node" }, 404);
        const kids = [...(reg?.nodes.values() ?? [])].filter((x) => x.sponsor === node), now = Date.now();
        const health = kids.map((k): { node: string; health: Health } => { const pr = repProfile(evidence, k.id, k.at, now); return { node: k.id, health: k.revoked ? "sanctioned" : tier(pr) === "flagged" ? "flagged" : pr.probation ? "probation" : "active" }; });
        const used = kids.filter((k) => now - k.at < defaultSponsorPolicy.capacity.perWindowDays * 86_400_000).length, mine = repProfile(evidence, node, n.at, now);
        const sample = { role: "receiver", ceiling: 5, scope: ["compute" as const], at: now, expires: now + defaultSponsorPolicy.ttlDays * 86_400_000 };
        return json({ capacity: capacity({ role: n.role, conductLo: mine.dims.conduct.lo, ageDays: (now - n.at) / 86_400_000, invitees: health.map((h) => h.health), usedThisWindow: used }), invitees: health, commitment: { en: commitmentText(sample, defaultSponsorPolicy, "en"), pt: commitmentText(sample, defaultSponsorPolicy, "pt") } }); }
      case "POST /api/sponsor/commitment": { const now = Date.now(), s = { role: String(body.role ?? "receiver"), ceiling: +body.ceiling || 5, scope: (body.scope ?? ["compute"]) as never, at: now, expires: now + (+body.days || defaultSponsorPolicy.ttlDays) * 86_400_000 }; return json({ en: commitmentText(s, defaultSponsorPolicy, "en"), pt: commitmentText(s, defaultSponsorPolicy, "pt"), allowed: defaultSponsorPolicy.table[String(body.sponsorRole ?? "root")] ?? null }); }
      case "POST /api/sponsor/simulate": return json(sharedRisk({ id: "sim", invitee: "x", severity: +body.severity || 1, inviteeLoss: +body.loss || 0.5, at: Date.now(), chain: body.chain ?? ["s1", "s2", "s3"], diligence: body.diligence }, body.spent ?? {}, { ...defaultSponsorPolicy, risk: { ...defaultSponsorPolicy.risk, ...(body.risk ?? {}) } }));
      case "POST /api/reputation/evidence": { const e = body as Evidence; if (!DIMS.includes(e.dim) || !e.node || typeof e.ok !== "boolean") return json({ error: "bad evidence" }, 400); evidence.push({ ...e, id: e.id ?? crypto.randomUUID(), at: e.at ?? Date.now() }); return json({ ok: true, n: evidence.length }); }
      case "GET /api/reputation/profile": { const node = q.get("node") ?? "", mine = evidence.filter((e) => e.node === node), pr = repProfile(evidence, node, reg?.node(node)?.at ?? Math.min(Date.now(), ...mine.map((e) => e.at)), Date.now()); return json({ ...pr, tier: tier(pr), entitled: entitled(pr), gates: Object.fromEntries(Object.keys(defaultRep.caps).map((c) => [c, qualifies(pr, c)])) }); }
      case "GET /api/reputation/explain": return json(explain(evidence, q.get("node") ?? "", (q.get("dim") ?? "training") as never, Date.now()));
      case "POST /api/cards/build": { const c = buildCard(body.release ?? {}); return json({ card: c, blockers: cardBlockers(c), md: { en: renderCard(c, "en"), pt: renderCard(c, "pt") }, hf: hfFrontMatter(c), diff: body.previous ? diffCards(buildCard(body.previous), c) : undefined }); }
      case "POST /api/cards/datasheet": return json(buildDatasheet(body));
      case "POST /api/charter/licences": return json(checkLicences(body.inputs ?? [], { license: String(body.license ?? "Apache-2.0"), commercialUse: body.commercialUse !== false }));
      case "POST /api/charter/release-check": return json({ blockers: releaseBlockers(body.record, +body.k || 1) });
      case "GET /api/network/presets": return json(NAT_PRESETS);
      case "POST /api/network/simulate": return json(simulateNet({ peers: Math.min(5000, +body.peers || 1000), preset: body.preset?.nat ? body.preset : String(body.preset ?? "home broadband"), seed: +body.seed || 1, attempts: +body.attempts || undefined, badRelays: +body.badRelays || 0, rootCapacity: +body.rootCapacity || undefined, windowSec: +body.windowSec || undefined }));
      case "GET /api/network/matrix": return json({ nats: NATS, matrix: NATS.map((a) => NATS.map((b) => natConnect({ nat: a }, { nat: b }))) });
      case "POST /api/root/estimate": return json(estimate({ nodes: +body.nodes, releasesPerDay: +body.releasesPerDay, manifestBytes: +body.manifestBytes, msgsPerNodeHour: +body.msgsPerNodeHour, msgBytes: +body.msgBytes, peerShare: +body.peerShare }));
      case "POST /api/root/loadtest": { const r = await loadTest(Math.min(2000, +body.nodes || 200)); return json({ nodes: r.nodes, requests: r.requests, cpuMsPerReq: r.cpuMsPerReq, ramMbPerNode: r.ramMbPerNode, p99Ms: r.p99Ms, steadyBytes: r.steady.bytes, releaseBytes: r.release.bytes }); }
      case "POST /api/auth/grant": reg!.grant(body.node, body.cap ?? "orchestrate", me!.id); return json({ ok: true });
      case "POST /api/auth/ungrant": reg!.ungrant(body.node, body.cap ?? "orchestrate", me!.id); return json({ ok: true });
      case "GET /api/release": return json({ items: pipeline!.list(), official: pipeline!.items.filter((c) => c.stage === "published").map((c) => c.official) });
      case "POST /api/release/advance": { // one stage at a time: candidate -> evaluated -> gated -> signed -> published
        const ref = String(body.ref);
        let c = pipeline!.items.find((x) => x.ref === ref);
        if (!c) return json({ item: pipeline!.submit(ref, +body.step || 0, me!.id) });
        const rs = (await loadDb(dbPath)).results.filter((r) => r.ckpt === (body.ckpt ?? c!.ref));
        if (c.stage === "candidate") return json({ item: pipeline!.evaluate(ref, Object.fromEntries(rs.filter((r) => r.score != null).map((r) => [r.task, r.score!]))) });
        if (c.stage === "evaluated") return json({ item: pipeline!.gate(ref, gateCheck(rs, { ...DEFAULT_GATE, ...(await Bun.file(join(evalsDir, "safety", "gate.json")).json().catch(() => ({}))) })) });
        if (c.stage === "gated") {
          if (quorum!.isCritical("checkpoint.publish") && !quorum!.approvedFor("checkpoint.publish", { ref })) return json({ pending: quorum!.propose(me!.id, "checkpoint.publish", { ref }), error: "needs a quorum approval first (see proposals)" }, 202);
          const official = await pipeline!.sign(ref, reg!.roots().map((r) => r.id));
          return json({ item: { ...c, official } });
        }
        if (c.stage === "signed") return json({ item: pipeline!.publish(ref) });
        return json({ item: c });
      }
      case "POST /api/auth/rotate": await reg!.rotate(body); return json({ ok: true });
      case "POST /api/auth/recovery": await reg!.setRecovery(me!.id, body.recoveryPub, body.sig); return json({ ok: true });
      case "POST /api/auth/emergency": return json(await reg!.emergencyRevoke(body.node, +body.effectiveAt, body.sig)); // authorised by the recovery signature itself, no session needed
      case "POST /api/auth/revoke": return json(reg!.revoke(body.node, me!.id));
      case "GET /api/auth": return json({ enabled: !!reg, me: me ?? null, policy: reg?.policy, nodes: reg ? [...reg.nodes.values()].map((n) => ({ id: n.id, role: n.role, sponsor: n.sponsor, parent: n.parent, frozen: n.frozen, caps: n.caps, revoked: n.revoked })).filter((n) => !me || can(me, "network.view.all", reg!.policy) || reg!.inBranch(me.id, n.id)) : [], audit: reg?.audit.entries.slice(-50) ?? [], verify: reg ? verifyAudit(reg.audit.entries) : null });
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
      case "GET /api/evals/report": // checkpoint vs its base on every shared task; regression = worse by more than the threshold (relative)
        return json(compareToBase(await loadDb(dbPath), q.get("ckpt") ?? "latest", q.get("base") ?? "", +(q.get("threshold") ?? 0.05)));
      case "POST /api/evals/run": return json({ tasks: await evalCkpt(body.ckpt, +body.limit || 200, !!body.heldout) });
      case "POST /api/evals/rate": {
        const db = await loadDb(dbPath);
        rate(db, body.ckpt, body.task, body.prompt, +body.rating);
        await saveDb(dbPath, db);
        return json({ ok: true });
      }
      case "GET /api/gov": {
        const mdir = join(govDir, "manifests"), ms = (() => { try { return readdirSync(mdir).map((x) => x.slice(0, -5)); } catch { return []; } })();
        return json({ policy: await policyOf(), publicKey: (await loadIdentity(join(govDir, "key.json"))).publicKey, requests: await requestsOf(), manifests: ms });
      }
      case "PUT /api/gov/policy": await Bun.write(join(govDir, "policy.json"), JSON.stringify(body)); return json({ ok: true });
      case "POST /api/gov/manifest": {
        const cfg = (await loadWorkspace(workspacePath)).sources.find((x) => x.id === body.source);
        if (!cfg) throw new Error("unknown source");
        const { pii: _p, exclude: _e, ...raw } = cfg, m = await buildManifest(await loadIdentity(join(govDir, "key.json")), cfg.id, cfg.license ?? "", cfg.origin ?? "", openSource(raw as typeof cfg).samples());
        await Bun.write(join(govDir, "manifests", `${cfg.id}.json`), JSON.stringify(m));
        return json({ entries: m.entries.length, root: m.root });
      }
      case "GET /api/gov/manifest": {
        const src = q.get("source")!, m = await manifestOf(src), cfg = (await loadWorkspace(workspacePath)).sources.find((x) => x.id === src);
        if (!m || !cfg) return json({ error: "no manifest: build one first" }, 404);
        const { pii: _p, exclude: _e, ...raw } = cfg, now: ReturnType<typeof entryOf>[] = [], pii: Record<string, number> = {};
        for await (const smp of openSource(raw as typeof cfg).samples()) { now.push(entryOf(smp.id, smp.raw as string)); if (typeof smp.raw === "string") pii[smp.id] = scanText(smp.raw).length; }
        return json({ valid: await verifyManifest(m), signer: m.signer, at: m.at, license: m.license, origin: m.origin, root: m.root, drift: drift(m, now), entries: m.entries.slice(0, 200).map((e) => ({ ...e, pii: pii[e.id] ?? 0 })), total: m.entries.length });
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
        return json({ summary: ann.summary(db), categories: ann.CATEGORIES, pending: db.instructions.filter((i) => i.status === "pending").slice(0, 20), redteam: db.redteam.slice(-5).reverse() });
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
      case "GET /api/adapter/download": {
        const name = q.get("name")!;
        if (!/^[\w.-]+$/.test(name)) throw new Error("bad name");
        return new Response(Bun.file(join(adaptersDir, `${name}.adapter`)), { headers: { "content-disposition": `attachment; filename="${name}.adapter"` } });
      }
      case "GET /api/perf": return json({ live: perfLive(), runs: await jsonOr<unknown[]>(perfPath, []) });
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
        const n = Math.min(64, Math.max(1, +body.peers || 8)), bad = Math.round(n * (+body.bad || 0)), job = demoJob({ steps: Math.min(200, +body.steps || 12), ...syncOpts(body) });
        const profile = { latencyMs: +body.latency || 0, jitterMs: +body.jitter || 0, dropRate: +body.drop || 0 };
        const peers = Array.from({ length: n }, (_, i) => peer({ ...profile, behavior: i < bad ? body.behavior : "honest" })), t = +body.timeout || 300;
        const report = await simulate({ job, strategy: body.strategy, peers, timeoutMs: t, tree: Math.min(16, +body.tree || 0) });
        const faulty = bad > 0 || profile.dropRate > 0, control = faulty ? await simulate({ job, strategy: body.strategy, peers: peers.map(() => peer({ latencyMs: profile.latencyMs, jitterMs: profile.jitterMs })), timeoutMs: t, tree: Math.min(16, +body.tree || 0) }) : null;
        const fin = (x: number) => (Number.isFinite(x) ? x : null); // NaN is not JSON
        const slim = (r: typeof report) => ({ ...r, finalLoss: fin(r.finalLoss), history: r.history.map((h) => ({ step: h.step, loss: fin(h.loss) })) });
        return json({ report: slim(report), control: control && slim(control) });
      }
      case "POST /api/sim/scaling": {
        const counts = (body.counts as number[]).map((x) => Math.min(64, +x)).filter(Boolean);
        return json(await scaling({ job: demoJob({ steps: Math.min(100, +body.steps || 8), ...syncOpts(body) }), strategy: body.strategy, counts, profile: { latencyMs: +body.latency || 0 } }));
      }
      case "GET /api/trust": {
        const L = job?.c.book.ledger;
        if (!job) return json({ live: false });
        await L?.flush();
        return json({ live: true, aggregator: job.c.job.aggregator ?? "mean", replicas: job.c.job.replicas ?? 1, workers: job.c.book.table(), privacy: job.c.job.privacy ? { ...job.c.job.privacy, epsilon: job.c.accountant.epsilon, rounds: job.c.accountant.rounds, delta: job.c.accountant.delta } : null, ledger: L ? { publicKey: L.id.publicKey, entries: L.entries.length, tail: L.entries.slice(-12).reverse(), verify: await verifyLedger(L.entries, L.id.publicKey) } : null });
      }
      case "GET /api/ledger": {
        const L = job?.c.book.ledger;
        if (!L) return json({ error: "no live run" }, 404);
        await L.flush();
        return new Response(JSON.stringify({ publicKey: L.id.publicKey, entries: L.entries }), { headers: { "content-type": "application/json", "content-disposition": 'attachment; filename="jabuti-ledger.json"' } });
      }
      case "POST /api/ledger/verify": return json(await verifyLedger(body.entries as LedgerEntry[], String(body.publicKey)));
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
        return json(job && { step: job.c.step, steps: job.c.job.steps, done: job.c.done, workers: job.c.workers.size, strategy: job.strategy, history: job.c.history.map((h) => h.loss), tokenizer: job.tokenizer, port: server.port });
      case "POST /api/generate": {
        const m = body.model || body.base ? await modelFor(body.model ?? `base:${body.base}`) : null, model = m?.model ?? job?.c.model ?? (await modelFor("latest")).model, t = get(m?.tokenizer ?? body.tokenizer ?? job?.tokenizer ?? "text/bytes");
        const out = generate(model, t.encode(body.prompt), { n: +body.n, temperature: +body.temperature, topK: 40 });
        return json({ text: t.decode(out) });
      }
    }
    return json({ error: "not found" }, 404);
  };

  const server: Bun.Server<undefined> = Bun.serve({
    port, hostname: bindHost, // nothing is exposed to the network until authentication is on or you ask for it
    websocket: { message: (ws, d) => job?.ws.websocket.message(ws, d) },
    async fetch(req, s) {
      const path = new URL(req.url).pathname;
      if (job?.ws.upgrade(req, s)) return undefined;
      const r = await job?.http(req);
      if (r) return r;
      const sr = await seed(req);
      if (sr) return sr;
      // Trusted env gate: generation endpoints require auth unless running in trusted mode (localhost without auth)
      const genPaths = ["/api/generate", "/api/safety/try", "/api/ann/pair"];
      if (!isTrusted && genPaths.includes(path) && !reg?.session(req.headers.get("authorization")?.replace(/^Bearer /, ""))) {
        return json({ error: "generation requires authentication in non-trusted environments. run with --auth or set trustedEnv=true for local dev" }, 401);
      }
      if (reg && path.startsWith("/api/") && !["/api/auth/challenge", "/api/auth/login", "/api/auth/join", "/api/auth/emergency"].includes(path) && !reg.session(req.headers.get("authorization")?.replace(/^Bearer /, ""))) return json({ error: "authentication required: bun packages/server/src/cli.ts login --key <key file>" }, 401);
      if (reg && path.startsWith("/api/")) { // server-side permission check: deny by default, same function the transports use
        const who = reg.session(req.headers.get("authorization")?.replace(/^Bearer /, "")), need = actionFor(req.method, path);
        if (need && need !== "invite" && !can(who, need, reg.policy)) { reg.audit.append("rejected", { reason: `${who?.role ?? "?"} lacks ${need}`, path }, who?.id); return json({ error: `forbidden: ${need} needs a higher role` }, 403); }
      }
      if (path.startsWith("/api/")) return api(req, path, reg?.session(req.headers.get("authorization")?.replace(/^Bearer /, ""))).catch((e) => json({ error: String(e.message ?? e) }, 400));
      return json({ error: "not found" }, 404); // API only: the UI lives in apps/studio
    },
  });
  return { server, stop: () => { killWorkers(); server.stop(true); } };
};
