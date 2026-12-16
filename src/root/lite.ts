import type { Registry } from "../identity/index.ts";
import type { ReachDirectory } from "../network/index.ts";
import { Budget } from "./budget.ts";
import { Pipeline, type SignedJob } from "./publication.ts";

export interface RootLiteOpts { port?: number; reg: Registry; pipeline: Pipeline; jobs?: () => SignedJob | null; hostname?: string; budget?: Budget; /** reachability records (signalling) */ reach?: ReachDirectory }

const json = (x: unknown, status = 200, headers: Record<string, string> = {}) => { const body = JSON.stringify(x); return new Response(body, { status, headers: { "content-type": "application/json", "content-length": String(body.length), ...headers } }); };

/** The root's request handler (also used directly by the load test). Every route is in the table below; anything else is 404. */
export const rootLiteHandler = ({ reg, pipeline, jobs, budget, reach }: Omit<RootLiteOpts, "port" | "hostname">) => {
  const tokenOf = (req: Request) => req.headers.get("authorization")?.replace(/^Bearer /, "");
  const routes: Record<string, (req: Request, url: URL) => Promise<Response> | Response> = {
    // directory with pagination and deltas: ?since=<audit version> returns only nodes touched since then
    "GET /directory": (_r, u) => {
      const since = +(u.searchParams.get("since") ?? 0), limit = Math.min(500, +(u.searchParams.get("limit") ?? 100)), offset = +(u.searchParams.get("offset") ?? 0), version = reg.audit.entries.length;
      const touched = since ? new Set(reg.audit.entries.slice(since).map((e) => e.node).filter(Boolean)) : null, all = [...reg.nodes.values()].filter((n) => !touched || touched.has(n.id));
      return json({ version, total: all.length, nodes: all.slice(offset, offset + limit).map((n) => ({ id: n.id, role: n.role, parent: n.parent, frozen: !!n.frozen, revoked: !!n.revoked })) });
    },
    "GET /policy": () => json(reg.policy),
    "GET /audit": (_r, u) => json(reg.audit.entries.slice(+(u.searchParams.get("from") ?? 0), +(u.searchParams.get("from") ?? 0) + 200)),
    "GET /job": () => { const j = jobs?.(); return j ? json(j) : json({ error: "no job" }, 404); },
    "POST /challenge": () => json({ nonce: reg.challenge() }),
    "POST /login": async (r) => { const b: any = await r.json(); return json({ token: await reg.login(b.node, b.nonce, b.sig) }); },
    "POST /join": async (r) => { const b: any = await r.json(); const n = await reg.join(b.token, b.publicKey, b.sig); return json({ id: n.id, role: n.role }); },
    // official manifests are immutable and content addressed: strong ETag, long cache, 304 on repeat
    "GET /manifest": (r, u) => {
      const o = pipeline.official(u.searchParams.get("ref") ?? "");
      if (!o) return json({ error: "not an official release" }, 404);
      const etag = `"${o.sig.slice(0, 16)}"`;
      return r.headers.get("if-none-match") === etag ? new Response(null, { status: 304, headers: { etag } }) : json(o, 200, { etag, "cache-control": "public, max-age=31536000, immutable" });
    },
    "GET /releases": () => json(pipeline.items.filter((c) => c.stage === "published").map((c) => c.official), 200, { "cache-control": "public, max-age=30" }),
    // signalling: tiny signed records with a TTL; the root never relays traffic
    "POST /reach": async (r) => { if (!reach) return json({ error: "no directory" }, 404); await reach.put((await r.json()) as never); return json({ ok: true }); },
    "GET /reach": (_r, u) => { const x = reach?.get(u.searchParams.get("node") ?? ""); return x ? json(x) : json({ error: "no fresh record" }, 404); },
    "GET /relays": () => json(reach?.relays() ?? []),
    "GET /usage": (r) => { const n = reg.session(tokenOf(r)); return n?.role === "root" && budget ? json({ ...budget.usage, byNode: undefined, top: budget.top(), limits: budget.limits, degraded: budget.degraded }) : json({ error: "root only" }, 403); },
  };
  const handle = async (req: Request) => {
    const url = new URL(req.url), h = routes[`${req.method} ${url.pathname}`];
    if (!h) return json({ error: "not found" }, 404);
    try { return await h(req, url); } catch (e) { return json({ error: (e as Error).message }, 400); }
  };
  const cacheable = (r: Request) => r.method === "GET" && /^\/(manifest|releases|directory|policy|job)$/.test(new URL(r.url).pathname);
  return { handle: budget ? budget.wrap(handle, (r) => reg.session(tokenOf(r))?.id, cacheable) : handle, routes: Object.keys(routes) };
};

/** Distribution-only root: directory, invites, auth, policy, signed manifests, audit. No gradients, no training, no model, no chunk bulk (manifests are tiny refs; chunks come from seeders).
 *  Anything not in the route table is a 404 by construction: there is no catch-all and no handler for /push, /weights, /api/*. */
export const startRootLite = (o: RootLiteOpts) => {
  const { handle, routes } = rootLiteHandler(o), server = Bun.serve({ port: o.port ?? 0, hostname: o.hostname ?? "127.0.0.1", fetch: handle });
  return { server, stop: () => server.stop(true), routes };
};
