import { fileURLToPath } from "node:url";
import { describeSource, loadWorkspace, makeBatcher, saveWorkspace } from "../datasets/index.ts";
import { asynchronous, Coordinator, httpHandler, sync, wsRoutes } from "../distributed/index.ts";
import { generate } from "../inference/index.ts";
import { get, list } from "../tokenizers/index.ts";
import { loadCheckpoint, saveCheckpoint } from "../training/index.ts";

const cli = fileURLToPath(new URL("../cli.ts", import.meta.url));
const json = (x: unknown, status = 200) => Response.json(x, { status });

/** Web UI + JSON API. Also hosts the coordinator of the running job, so external workers can join the same port. */
export const startStudio = ({ port = 3000, workspacePath = "data/workspace.json", ckptPath = "data/model.ckpt" } = {}) => {
  let job: { c: Coordinator; http: ReturnType<typeof httpHandler>; ws: ReturnType<typeof wsRoutes>; procs: Bun.Subprocess[]; tokenizer: string; strategy: string } | null = null;
  const killWorkers = () => job?.procs.forEach((p) => p.kill());

  const startJob = async (b: any) => {
    killWorkers();
    const w = await loadWorkspace(workspacePath), mix = w.mixtures.find((m) => m.id === b.mixture);
    if (!mix) throw new Error(`unknown mixture ${b.mixture}`);
    const ctx = +b.ctx, probe = await makeBatcher(w.sources, mix, { ctx, B: 1, seed: 1 });
    const spec = { model: { vocab: probe.vocab, ctx, dim: +b.dim, heads: +b.heads, layers: +b.layers }, seed: 1, lr: +b.lr, steps: +b.steps, batch: +b.batch, sources: w.sources, mixture: mix };
    const c = new Coordinator(spec, b.strategy === "async" ? asynchronous() : sync());
    const tokenizer = mix.entries[0]!.tokenizer;
    c.onStep = async () => { if (c.done) await saveCheckpoint(ckptPath, c.model, c.step, { tokenizer }); };
    const procs = Array.from({ length: +b.workers }, () => Bun.spawn([process.execPath, cli, "worker", "--url", `http://localhost:${server.port}`], { stdout: "ignore", stderr: "ignore" }));
    job = { c, http: httpHandler(c), ws: wsRoutes(c), procs, tokenizer, strategy: b.strategy };
  };

  const api = async (req: Request, path: string): Promise<Response> => {
    const q = new URL(req.url).searchParams, body = req.method === "GET" ? null : await req.json().catch(() => ({}));
    switch (`${req.method} ${path}`) {
      case "GET /api/state":
        return json({ workspace: await loadWorkspace(workspacePath), tokenizers: list().map(({ id, modality, vocabSize }) => ({ id, modality, vocabSize })) });
      case "PUT /api/workspace": await saveWorkspace(workspacePath, body); return json({ ok: true });
      case "GET /api/describe": {
        const cfg = (await loadWorkspace(workspacePath)).sources.find((s) => s.id === q.get("source"));
        return cfg ? json(await describeSource(cfg, q.get("tokenizer")!)) : json({ error: "unknown source" }, 404);
      }
      case "POST /api/tokenize": {
        const t = get(body.tokenizer), ids = t.encode(body.text);
        return json({ ids: [...ids].slice(0, 500), count: ids.length });
      }
      case "POST /api/train": await startJob(body); return json({ ok: true });
      case "POST /api/stop": killWorkers(); job = null; return json({ ok: true });
      case "GET /api/job":
        return json(job && { step: job.c.step, steps: job.c.job.steps, done: job.c.done, workers: job.c.workers.size, strategy: job.strategy, history: job.c.history.map((h) => h.loss), tokenizer: job.tokenizer, port: server.port });
      case "POST /api/generate": {
        const model = job?.c.model ?? (await loadCheckpoint(ckptPath)).model, t = get(body.tokenizer ?? job?.tokenizer ?? "text/bytes");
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
