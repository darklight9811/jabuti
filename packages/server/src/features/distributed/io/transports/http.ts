import { bench } from "../../../bench/index.ts";
import { hasKey, joinHeaders } from "../../../auth/index.ts";
import type { Node } from "../../domain/protocol.ts";
import type { Joined, Link, Update } from "../../domain/protocol.ts";

const bytes = (u: Update) =>
  new Response(u.weights as unknown as BodyInit, {
    headers: { "x-step": String(u.step), "x-done": String(u.done), "x-wait": String(u.waitMs ?? 0), ...(u.roster ? { "x-roster": JSON.stringify(u.roster) } : {}) },
  });
const readUpdate = async (r: Response): Promise<Update> =>
  !r.ok
    ? Promise.reject(new Error(`${r.status} ${await r.text()}`))
    : {
        step: +r.headers.get("x-step")!,
        done: r.headers.get("x-done") === "true",
        waitMs: +(r.headers.get("x-wait") ?? 0),
        weights: new Float32Array(await r.arrayBuffer()),
        roster: r.headers.has("x-roster") ? JSON.parse(r.headers.get("x-roster")!) : undefined,
      };

/** Bun.serve limits for a server that hosts a coordinator. A push carries 4 bytes per parameter (88M parameters = 354 MB, over Bun's 128 MB default, which cut the connection and killed the worker),
 *  and its answer waits for the barrier and the optimizer step, longer than the 10 s idle default. */
export const COORDINATOR_LIMITS = { maxRequestBodySize: 4 * 1024 ** 3, idleTimeout: 0 };

/** Request handler for the coordinator's HTTP routes; returns undefined for paths it doesn't own (so the studio can mount it). */
export const httpHandler =
  (c: Node) =>
  async (req: Request): Promise<Response | undefined> => {
    const url = new URL(req.url);
    if (req.method === "POST" && url.pathname === "/share") {
      // a worker from another machine, before it joins
      try {
        await c.share?.();
        return Response.json({ ok: true });
      } catch (e) {
        return new Response((e as Error).message, { status: 500 });
      }
    }
    if (req.method === "POST" && url.pathname === "/join") {
      const { worker, shard, job, update } = c.join(url.searchParams.get("key") ?? undefined);
      return Response.json({ worker, shard, job, step: update.step });
    }
    if (req.method === "GET" && url.pathname === "/job") return Response.json((c as { job?: unknown }).job ?? {}); // read-only peek for inference nodes: does not register a worker
    if (req.method === "GET" && url.pathname === "/weights") return bytes(c.update());
    if (req.method === "POST" && url.pathname === "/push") {
      const q = url.searchParams,
        payload = { codec: q.get("codec") ?? "f32", n: +q.get("n")!, bytes: new Uint8Array(await req.arrayBuffer()) };
      const stats = req.headers.get("x-stats");
      try {
        return bytes(await c.push(q.get("worker")!, +q.get("step")!, +q.get("loss")!, payload, stats ? JSON.parse(stats) : undefined));
      } catch (e) {
        return new Response((e as Error).message, { status: 403 });
      } // the node refused this push
    }
  };

export const serveHttp = (c: Node, port = 0, key = process.env.JABUTI_JOIN_KEY) => {
  const h = httpHandler(c);
  return Bun.serve({
    port,
    ...COORDINATOR_LIMITS,
    fetch: async (req) => (!hasKey(req, key) ? new Response("join key required", { status: 401 }) : ((await h(req)) ?? new Response("not found", { status: 404 }))),
  });
};

export const httpLink = (base: string): Link => ({
  async join(key) {
    const r = await fetch(`${base}/join${key ? `?key=${key}` : ""}`, { method: "POST", headers: joinHeaders() });
    if (!r.ok) throw new Error(`no run to join at ${base} (${r.status})`);
    const j = (await r.json()) as Omit<Joined, "update">;
    return { ...j, update: await readUpdate(await fetch(`${base}/weights`, { headers: joinHeaders() })) };
  },
  async push(worker, step, loss, p, stats) {
    const q = new URLSearchParams({ worker, step: String(step), loss: String(loss), codec: p.codec, n: String(p.n) });
    const u = await readUpdate(
      await fetch(`${base}/push?${q}`, {
        method: "POST",
        body: p.bytes as unknown as BodyInit,
        headers: { ...joinHeaders(), ...(stats ? { "x-stats": JSON.stringify(stats) } : {}) },
        timeout: false,
      } as RequestInit),
    );
    bench.count("net.bytes.out", p.bytes.length);
    bench.count("net.bytes.in", u.weights.byteLength);
    return u;
  },
});
