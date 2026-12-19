import { refFile } from "../../chunks/index.ts";
import { hasKey, joinHeaders } from "../../auth/index.ts";
import type { JobConfig } from "../../distributed/index.ts";
import { copyBase, GPT, setWeights } from "../../model/index.ts";
import { ensureTokenizers, get } from "../../tokenizers/index.ts";
import { loadCheckpoint } from "../../training/index.ts";
import { generate } from "../index.ts";

/** `key` is the join key: sent to the coordinator, and asked of whoever calls this node.
 *  Inference-only role: follows a coordinator's weights without ever joining it (no gradients, never waited for by a barrier) and answers POST /generate {prompt, n, temperature}. */
export const startInferenceNode = async ({ url, port = 0, refreshMs = 2000, key = process.env.JABUTI_JOIN_KEY }: { url: string; port?: number; refreshMs?: number; key?: string }) => {
  const base = url.replace(/\/$/, "");
  const coordinator = async (path: string) => {
    const r = await fetch(`${base}/${path}`, { headers: joinHeaders(key) });
    if (!r.ok) throw new Error(`${base}/${path}: ${r.status}${r.status === 401 ? " (wrong or missing join key)" : ""}`);
    return r;
  };
  const job = (await (await coordinator("job")).json()) as JobConfig,
    model = new GPT(job.model, job.seed);
  if (job.base) copyBase(model, (await loadCheckpoint(job.base.startsWith("ref:") ? await refFile(job.base.slice(4), job.peers ?? []) : job.base)).model);
  await ensureTokenizers(job.tokenizers);
  const tok = get(job.mixture.entries[0]!.tokenizer);
  const node = {
    step: -1,
    refreshes: 0,
    server: undefined as unknown as ReturnType<typeof Bun.serve>,
    stop: () => {
      clearInterval(timer);
      node.server.stop(true);
    },
    refresh: async () => {
      const r = await coordinator("weights");
      setWeights(model, new Float32Array(await r.arrayBuffer()), true);
      node.step = +r.headers.get("x-step")!;
      node.refreshes++;
    },
  };
  await node.refresh();
  const timer = setInterval(() => node.refresh().catch(() => {}), refreshMs);
  node.server = Bun.serve({
    port,
    async fetch(req) {
      if (!hasKey(req, key)) return new Response("join key required", { status: 401 });
      const { pathname } = new URL(req.url);
      if (req.method === "GET" && pathname === "/info") return Response.json({ step: node.step, refreshes: node.refreshes, model: job.model });
      if (req.method === "POST" && pathname === "/generate") {
        const b = (await req.json()) as { prompt?: string; n?: number; temperature?: number },
          ids = tok.encode(b.prompt ?? "");
        return Response.json({ step: node.step, text: (b.prompt ?? "") + (tok.decode(generate(model, ids, { n: Math.min(500, b.n ?? 100), temperature: b.temperature ?? 0.8, topK: 40 })) as string) });
      }
      return new Response("not found", { status: 404 });
    },
  });
  return node;
};
