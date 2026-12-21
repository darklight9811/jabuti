import { Elysia } from "elysia";
import { startServer } from "@jabuti/server/src/server.ts";
import { COORDINATOR_LIMITS } from "@jabuti/server/src/features/distributed/index.ts";
import { listener } from "@jabuti/server/src/features/reach/index.ts";
import { storage } from "@jabuti/server/src/features/storage/index.ts";

/** The model server's one public URL. The studio asks for it on first run (onboarding) and calls it directly. */
const port = +(process.env.PORT ?? 3000);
const url = process.env.JABUTI_PUBLIC_URL ?? `http://localhost:${port}`;
/** /api needs an account and the worker protocol needs the join key, both in plain HTTP: loopback unless you set HOST. */
const host = process.env.HOST ?? "127.0.0.1";
/** Browser origins allowed to call this server (the studio). */
const origins = (process.env.JABUTI_ORIGINS ?? "http://localhost:3001,http://127.0.0.1:3001").split(",");

// The existing API (training, evals, governance, ...) is mounted in-process: `legacy.handle` for HTTP, `legacy.websocket` for workers on /ws.
const legacy = startServer({ port: 0, host: "127.0.0.1" });

const health = () => ({ ok: true, name: "jabuti model server", url });
export const app = new Elysia()
  .onRequest(({ request, set }) => {
    if (new URL(request.url).pathname.startsWith("/api/storage") && !legacy.allowed(request)) {
      set.status = 401;
      return { error: "sign in first" };
    }
  })
  .get("/health", health)
  .get("/api/health", health)
  .get("/api/storage", async () => {
    const keys = await storage.list();
    return { keys, empty: keys.length === 0 };
  })
  .get("/api/storage/*", async ({ params, set }) => {
    const data = await storage.get(params["*"]);
    if (!data) {
      set.status = 404;
      return { error: "not found" };
    }
    return new Response(data as BodyInit);
  })
  .put("/api/storage/*", async ({ params, request }) => {
    const o = await storage.put(params["*"], new Uint8Array(await request.arrayBuffer()));
    return { key: o.key, hash: o.hash };
  })
  .delete("/api/storage/*", async ({ params }) => {
    await storage.delete(params["*"]);
    return { ok: true };
  })
  .onError(({ error, set }) => {
    set.status = 400;
    return { error: error instanceof Error ? error.message : String(error) };
  })
  .all("/*", ({ request }) => legacy.handle(request)); // everything else: the existing API

/** CORS for the allowed studio origins around Elysia; /ws goes straight to the legacy handler (it needs the public server to upgrade). */
const fetch = async (req: Request, s: Bun.Server<undefined>) => {
  const origin = req.headers.get("origin"),
    cors: Record<string, string> =
      origin && origins.includes(origin)
        ? {
            "access-control-allow-origin": origin,
            "access-control-allow-headers": "authorization, content-type",
            "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
            "access-control-expose-headers": "content-disposition",
            vary: "origin",
          }
        : {};
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (new URL(req.url).pathname === "/ws") return legacy.handle(req, s);
  // accounts go straight to the legacy handler too: limiting sign-in attempts needs the caller's address
  const res = new URL(req.url).pathname.startsWith("/api/auth/") ? (await legacy.handle(req, s))! : await app.fetch(req),
    out = new Response(res.body, res);
  for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
  return out;
};

export const listen = () => {
  const serve = (hostname: string) => Bun.serve({ port, hostname, websocket: legacy.websocket, fetch, ...COORDINATOR_LIMITS });
  let server = serve(host);
  Object.assign(listener, {
    host,
    port,
    // the studio's "let other machines connect" fix: listen on every address from now on (until restart). Deferred so the request that asked still gets its answer.
    rebind: (h: string) => {
      listener.host = h;
      setTimeout(() => {
        void server.stop();
        server = serve(h);
      }, 50);
    },
  });
  console.log(`jabuti model server on ${url}`);
};
if (import.meta.main) listen();
