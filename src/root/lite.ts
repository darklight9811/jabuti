import type { Registry } from "../identity/index.ts";
import { Pipeline, type SignedJob } from "./publication.ts";

export interface RootLiteOpts { port?: number; reg: Registry; pipeline: Pipeline; jobs?: () => SignedJob | null; hostname?: string }

/** Distribution-only root: directory, invites, auth, policy, signed manifests, audit. No gradients, no training, no model, no chunk bulk (manifests are tiny refs; chunks come from seeders).
 *  Anything not listed here is a 404 by construction: there is no catch-all and no handler for /push, /weights, /api/*. */
export const startRootLite = ({ port = 0, reg, pipeline, jobs, hostname = "127.0.0.1" }: RootLiteOpts) => {
  const json = (x: unknown, status = 200) => Response.json(x, { status });
  const routes: Record<string, (req: Request, url: URL) => Promise<Response> | Response> = {
    "GET /directory": () => json(reg.toJSON().nodes.map((n) => ({ id: n.id, role: n.role, parent: n.parent, frozen: !!n.frozen, revoked: !!n.revoked }))),
    "GET /policy": () => json(reg.policy),
    "GET /audit": (_r, u) => json(reg.audit.entries.slice(+(u.searchParams.get("from") ?? 0))),
    "GET /job": () => { const j = jobs?.(); return j ? json(j) : json({ error: "no job" }, 404); },
    "POST /challenge": () => json({ nonce: reg.challenge() }),
    "POST /login": async (r) => { const b: any = await r.json(); return json({ token: await reg.login(b.node, b.nonce, b.sig) }); },
    "POST /join": async (r) => { const b: any = await r.json(); const n = await reg.join(b.token, b.publicKey, b.sig); return json({ id: n.id, role: n.role }); },
    "GET /manifest": (_r, u) => { const o = pipeline.official(u.searchParams.get("ref") ?? ""); return o ? json(o) : json({ error: "not an official release" }, 404); }, // unsigned or unpublished candidates are never served as official
    "GET /releases": () => json(pipeline.items.filter((c) => c.stage === "published").map((c) => c.official)),
  };
  const server = Bun.serve({
    port, hostname,
    async fetch(req) {
      const url = new URL(req.url), h = routes[`${req.method} ${url.pathname}`];
      if (!h) return json({ error: "not found" }, 404);
      try { return await h(req, url); } catch (e) { return json({ error: (e as Error).message }, 400); }
    },
  });
  return { server, stop: () => server.stop(true), routes: Object.keys(routes) };
};
