import { mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describeSource, loadWorkspace, makeBatcher, openSource, saveWorkspace } from "../datasets/index.ts";
import { asynchronous, Coordinator, httpHandler, sync, wsRoutes } from "../distributed/index.ts";
import { loadDb, loadTasks, rate, record, runTask, saveDb } from "../evals/index.ts";
import { generate } from "../inference/index.ts";
import { getWeights, loadGPT2 } from "../model/index.ts";
import { compare, ensureTokenizers, get, list, register, saveBPE, trainBPE, unregister } from "../tokenizers/index.ts";
import { loadCheckpoint, saveCheckpoint } from "../training/index.ts";

const cli = fileURLToPath(new URL("../cli.ts", import.meta.url));
const json = (x: unknown, status = 200) => Response.json(x, { status });

/** Web UI + JSON API. Also hosts the coordinator of the running job, so external workers can join the same port. */
export const startStudio = ({ port = 3000, workspacePath = "data/workspace.json", ckptPath = "data/model.ckpt" } = {}) => {
  let job: { c: Coordinator; http: ReturnType<typeof httpHandler>; ws: ReturnType<typeof wsRoutes>; procs: Bun.Subprocess[]; tokenizer: string; strategy: string } | null = null;
  const root = dirname(ckptPath), baseDir = join(root, "base"), runsDir = join(root, "runs"), evalsDir = join(root, "evals"), dbPath = join(evalsDir, "results.json");
  const names = (d: string) => { try { return readdirSync(d).filter((f) => f.endsWith(".ckpt")).map((f) => f.slice(0, -5)); } catch { return []; } };
  const ckptFile = (n: string) => (n === "latest" ? ckptPath : n.startsWith("base:") ? join(baseDir, `${n.slice(5)}.ckpt`) : join(runsDir, `${n.slice(4)}.ckpt`));
  const evalCkpt = async (name: string, limit = 200) => {
    const tasks = await loadTasks(evalsDir);
    if (!tasks.length) return 0;
    const c = await loadCheckpoint(ckptFile(name));
    await ensureTokenizers((await loadWorkspace(workspacePath)).tokenizers);
    const tok = get(String((c as Record<string, unknown>).tokenizer ?? "text/bytes")), db = await loadDb(dbPath);
    for (const t of tasks) record(db, name, runTask(c.model, tok, t, limit));
    await saveDb(dbPath, db);
    return tasks.length;
  };
  const killWorkers = () => job?.procs.forEach((p) => p.kill());

  const startJob = async (b: any) => {
    killWorkers();
    const w = await loadWorkspace(workspacePath), mix = w.mixtures.find((m) => m.id === b.mixture);
    if (!mix) throw new Error(`unknown mixture ${b.mixture}`);
    await ensureTokenizers(w.tokenizers);
    const ctx = +b.ctx, probe = await makeBatcher(w.sources, mix, { ctx, B: 1, seed: 1 });
    const base = b.init ? await loadCheckpoint(join(baseDir, `${b.init}.ckpt`)) : null;
    const model = base ? base.model.cfg : { vocab: probe.vocab, ctx, dim: +b.dim, heads: +b.heads, layers: +b.layers };
    if (base && ctx > model.ctx) throw new Error(`window ${ctx} > base model ctx ${model.ctx}`);
    const spec = { model, window: ctx, seed: 1, lr: +b.lr, steps: +b.steps, batch: +b.batch, sources: w.sources, mixture: mix, tokenizers: w.tokenizers };
    const c = new Coordinator(spec, b.strategy === "async" ? asynchronous() : sync(), base ? getWeights(base.model) : undefined);
    const tokenizer = mix.entries[0]!.tokenizer;
    c.onStep = async () => {
      if (!c.done) return;
      await saveCheckpoint(ckptPath, c.model, c.step, { tokenizer });
      const id = `${mix.id}-${Date.now().toString(36)}`;
      await saveCheckpoint(join(runsDir, `${id}.ckpt`), c.model, c.step, { tokenizer });
      await evalCkpt(`run:${id}`).catch((e) => console.error("auto-eval failed:", e));
    };
    const procs = Array.from({ length: +b.workers }, () => Bun.spawn([process.execPath, cli, "worker", "--url", `http://localhost:${server.port}`], { stdout: "ignore", stderr: "ignore" }));
    job = { c, http: httpHandler(c), ws: wsRoutes(c), procs, tokenizer, strategy: b.strategy };
  };

  const api = async (req: Request, path: string): Promise<Response> => {
    const q = new URL(req.url).searchParams, body = req.method === "GET" ? null : await req.json().catch(() => ({}));
    switch (`${req.method} ${path}`) {
      case "GET /api/state": {
        const workspace = await loadWorkspace(workspacePath);
        await ensureTokenizers(workspace.tokenizers);
        return json({ workspace, bases: names(baseDir), runs: names(runsDir), tokenizers: list().map(({ id, modality, vocabSize }) => ({ id, modality, vocabSize })) });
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
        const w = await loadWorkspace(workspacePath), cfg = w.sources.find((x) => x.id === body.source);
        if (!cfg || cfg.modality !== "text") throw new Error("pick a text source");
        const texts: string[] = [];
        let n = 0;
        for await (const smp of openSource(cfg).samples()) { texts.push(smp.raw as string); if ((n += (smp.raw as string).length) > 5e6) break; } // ponytail: 5M chars cap; stream if you need more
        const id = `bpe/${body.name}`, dir = join(dirname(ckptPath), "tokenizers", body.name), t = trainBPE(id, texts, +body.vocab || 1000);
        await saveBPE(dir, t);
        unregister(id); register(t);
        w.tokenizers = [...(w.tokenizers ?? []).filter((x) => x.id !== id), { id, kind: "bpe", dir }];
        await saveWorkspace(workspacePath, w);
        return json({ id, vocab: t.vocabSize, merges: t.merges.length, chars: n });
      }
      case "POST /api/tokenizer/compare":
        return json(compare(body.text, (body.ids as string[]).map((i) => get(i))));
      case "GET /api/evals": {
        const db = await loadDb(dbPath);
        return json({ tasks: (await loadTasks(evalsDir)).map((t) => ({ id: t.id, kind: t.kind, n: t.items.length })), results: db.results, queue: db.outputs.filter((o) => o.rating === undefined).slice(0, 10) });
      }
      case "POST /api/evals/run": return json({ tasks: await evalCkpt(body.ckpt, +body.limit || 200) });
      case "POST /api/evals/rate": {
        const db = await loadDb(dbPath);
        rate(db, body.ckpt, body.task, body.prompt, +body.rating);
        await saveDb(dbPath, db);
        return json({ ok: true });
      }
      case "POST /api/train": await startJob(body); return json({ ok: true });
      case "POST /api/stop": killWorkers(); job = null; return json({ ok: true });
      case "GET /api/job":
        return json(job && { step: job.c.step, steps: job.c.job.steps, done: job.c.done, workers: job.c.workers.size, strategy: job.strategy, history: job.c.history.map((h) => h.loss), tokenizer: job.tokenizer, port: server.port });
      case "POST /api/generate": {
        const model = body.base ? (await loadCheckpoint(join(baseDir, `${body.base}.ckpt`))).model : (job?.c.model ?? (await loadCheckpoint(ckptPath)).model), t = get(body.tokenizer ?? job?.tokenizer ?? "text/bytes");
        const out = generate(model, t.encode(body.prompt), { n: +body.n, temperature: +body.temperature, topK: 40 });
        return json({ text: t.decode(out) });
      }
    }
    return json({ error: "not found" }, 404);
  };

  const server: Bun.Server<undefined> = Bun.serve({
    port,
    websocket: { message: (ws, d) => job?.ws.websocket.message(ws, d) },
    async fetch(req, s) {
      const path = new URL(req.url).pathname;
      if (job?.ws.upgrade(req, s)) return undefined;
      const r = await job?.http(req);
      if (r) return r;
      if (path.startsWith("/api/")) return api(req, path).catch((e) => json({ error: String(e.message ?? e) }, 400));
      return new Response(Bun.file(new URL("./index.html", import.meta.url)));
    },
  });
  return { server, stop: () => { killWorkers(); server.stop(true); } };
};
