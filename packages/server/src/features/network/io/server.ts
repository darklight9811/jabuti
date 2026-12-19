import type { ServerWebSocket } from "bun";
import { hasKey } from "../../auth/index.ts";
import { open, seal, sessionKey, newEnd, Relay } from "../app/relay.ts";

/** WebSocket front of a Relay: `POST /circuit {to}` opens a circuit; both ends connect to `/relay?circuit=ID` and exchange binary frames. A node names itself with the `x-node` header (or `?node=`).
 *  With a key only its holders get in; they still trust each other's names. */
export const relayServer = (relay: Relay, port = 0, key = process.env.JABUTI_JOIN_KEY) => {
  const socks = new Map<string, ServerWebSocket<{ circuit: string; node: string }>>(); // `${circuit}|${node}`
  const server = Bun.serve<{ circuit: string; node: string }>({
    port,
    hostname: "127.0.0.1",
    async fetch(req, s) {
      if (!hasKey(req, key)) return new Response("join key required", { status: 401 });
      const url = new URL(req.url),
        node = req.headers.get("x-node") ?? url.searchParams.get("node");
      if (!node) return new Response("x-node required", { status: 400 });
      if (req.method === "POST" && url.pathname === "/circuit") {
        try {
          return Response.json({ circuit: relay.open(node, String(((await req.json()) as { to: string }).to)) });
        } catch (e) {
          return new Response((e as Error).message, { status: 429 });
        }
      }
      if (url.pathname === "/relay") {
        const circuit = url.searchParams.get("circuit") ?? "",
          c = relay.circuits.get(circuit);
        if (!c || (c.a !== node && c.b !== node)) return new Response("not your circuit", { status: 403 });
        return s.upgrade(req, { data: { circuit, node } }) ? undefined : new Response("ws only", { status: 426 });
      }
      return new Response("not found", { status: 404 });
    },
    websocket: {
      open(ws) {
        socks.set(`${ws.data.circuit}|${ws.data.node}`, ws);
        for (const f of relay.receive(ws.data.circuit, ws.data.node)) ws.sendBinary(f); // frames that arrived before this end connected
      },
      message(ws, data) {
        const { circuit, node } = ws.data,
          c = relay.circuits.get(circuit);
        try {
          relay.forward(circuit, node, new Uint8Array(data as Buffer));
          const peer = socks.get(`${circuit}|${node === c!.a ? c!.b : c!.a}`);
          if (peer) for (const f of relay.receive(circuit, peer.data.node)) peer.sendBinary(f);
        } catch (e) {
          const msg = (e as Error).message;
          for (const n of [c?.a, c?.b]) {
            const w = socks.get(`${circuit}|${n}`);
            w?.close(1008, msg.slice(0, 100));
          }
        }
      },
      close(ws) {
        socks.delete(`${ws.data.circuit}|${ws.data.node}`);
      },
    },
  });
  return { server, stop: () => server.stop(true) };
};

/** An end-to-end encrypted channel over any frame transport (relay socket or direct socket). */
export class Channel {
  private sendN = 0;
  private recvN = 0;
  private constructor(
    private key: CryptoKey,
    private raw: (frame: Uint8Array) => void,
  ) {}
  static async establish(circuit: string, io: { send: (b: Uint8Array | string) => void; recv: () => Promise<Uint8Array | string> }) {
    const end = await newEnd();
    io.send(JSON.stringify({ pub: end.pub }));
    const raw = await io.recv(),
      theirs = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw)) as { pub: string };
    return new Channel(await sessionKey(end.priv, theirs.pub, circuit), (f) => io.send(f));
  }
  async send(data: Uint8Array) {
    this.raw(await seal(this.key, this.sendN++, data));
  }
  async read(frame: Uint8Array) {
    return open(this.key, frame, this.recvN++);
  }
}
