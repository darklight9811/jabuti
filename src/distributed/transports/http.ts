import type { Coordinator } from "../coordinator.ts";
import type { Joined, Link, Update } from "../protocol.ts";

const bytes = (u: Update) => new Response(u.weights as unknown as BodyInit, { headers: { "x-step": String(u.step), "x-done": String(u.done) } });
const readUpdate = async (r: Response): Promise<Update> => ({
  step: +r.headers.get("x-step")!, done: r.headers.get("x-done") === "true", weights: new Float32Array(await r.arrayBuffer()),
});

/** Request handler for the coordinator's HTTP routes; returns undefined for paths it doesn't own (so the studio can mount it). */
export const httpHandler = (c: Coordinator) => async (req: Request): Promise<Response | undefined> => {
  const url = new URL(req.url);
  if (req.method === "POST" && url.pathname === "/join") {
    const { worker, shard, job, update } = c.join();
    return Response.json({ worker, shard, job, step: update.step });
  }
  if (req.method === "GET" && url.pathname === "/weights") return bytes(c.update());
  if (req.method === "POST" && url.pathname === "/push") {
    const q = url.searchParams, grads = new Float32Array(await req.arrayBuffer());
    return bytes(await c.push(q.get("worker")!, +q.get("step")!, +q.get("loss")!, grads));
  }
};

export const serveHttp = (c: Coordinator, port = 0) => {
  const h = httpHandler(c);
  return Bun.serve({ port, fetch: async (req) => (await h(req)) ?? new Response("not found", { status: 404 }) });
};

export const httpLink = (base: string): Link => ({
  async join() {
    const j = (await (await fetch(`${base}/join`, { method: "POST" })).json()) as Omit<Joined, "update">;
    return { ...j, update: await readUpdate(await fetch(`${base}/weights`)) };
  },
  async push(worker, step, loss, grads) {
    const q = new URLSearchParams({ worker, step: String(step), loss: String(loss) });
    return readUpdate(await fetch(`${base}/push?${q}`, { method: "POST", body: grads as unknown as BodyInit }));
  },
});
