import type { Server, ServerWebSocket } from "bun";
import { bench } from "../../../bench/index.ts";
import type { Node } from "../../domain/protocol.ts";
import type { Joined, Link, Update } from "../../domain/protocol.ts";
import { decode, encode, f32 } from "./frame.ts";
import { hasKey, joinHeaders } from "../../../auth/index.ts";

/** Mount into any Bun.serve: call `upgrade` from fetch (path /ws), pass `websocket` through. */
export const wsRoutes = (c: Node) => ({
  upgrade: (req: Request, server: Server<unknown>) => new URL(req.url).pathname === "/ws" && server.upgrade(req, { data: undefined }),
  websocket: {
    async message(ws: ServerWebSocket<unknown>, data: string | Buffer) {
      const { head, bytes } = decode(data as Buffer),
        id = head.id;
      if (head.type === "join") {
        const { worker, shard, job, update } = c.join(head.key);
        ws.sendBinary(encode({ id, worker, shard, job, step: update.step, done: update.done, roster: update.roster }, update.weights));
      } else if (head.type === "push") {
        try {
          const u = await c.push(head.worker, head.step, head.loss, { codec: head.codec, n: head.n, bytes }, head.stats);
          ws.sendBinary(encode({ id, step: u.step, done: u.done, wait: u.waitMs, roster: u.roster }, u.weights));
        } catch (e) {
          ws.sendBinary(encode({ id, error: (e as Error).message }));
        }
      }
    },
  },
});

export const wsLink = (url: string): Link => {
  const ws = new WebSocket(url, { headers: joinHeaders() } as unknown as string[]),
    pending = new Map<number, (r: ReturnType<typeof decode>) => void>();
  ws.binaryType = "arraybuffer";
  ws.onmessage = (e) => {
    const r = decode(e.data as ArrayBuffer);
    pending.get(r.head.id)?.(r);
    pending.delete(r.head.id);
  };
  const opened = new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error(`cannot connect to ${url}`));
  });
  let n = 0;
  const call = async (head: object, payload?: Float32Array | Uint8Array) => {
    await opened;
    const id = ++n;
    return new Promise<ReturnType<typeof decode>>((res) => {
      pending.set(id, res);
      ws.send(encode({ ...head, id }, payload));
    });
  };
  const upd = (r: ReturnType<typeof decode>): Update => ({ step: r.head.step, done: r.head.done, weights: f32(r.bytes), waitMs: r.head.wait, roster: r.head.roster });
  return {
    async join(key) {
      const r = await call({ type: "join", key });
      return { worker: r.head.worker, shard: r.head.shard, job: r.head.job, update: upd(r) } satisfies Joined;
    },
    push: async (worker, step, loss, p, stats) => {
      const r = await call({ type: "push", worker, step, loss, stats, codec: p.codec, n: p.n }, p.bytes);
      if (r.head.error) throw new Error(r.head.error);
      const u = upd(r);
      bench.count("net.bytes.out", p.bytes.length);
      bench.count("net.bytes.in", u.weights.byteLength);
      return u;
    },
    close: () => ws.close(),
  };
};

export const serveWs = (c: Node, port = 0, key = process.env.JABUTI_JOIN_KEY) => {
  const { upgrade, websocket } = wsRoutes(c);
  return Bun.serve({
    port,
    fetch: (req, s) => (!hasKey(req, key) ? new Response("join key required", { status: 401 }) : upgrade(req, s) ? undefined : new Response("ws only", { status: 426 })),
    websocket,
  });
};
