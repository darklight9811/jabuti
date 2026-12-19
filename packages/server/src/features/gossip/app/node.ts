import { hasKey } from "../../auth/index.ts";
import type { GossipPeer } from "../domain/peer.ts";
import { httpWire } from "../domain/wire.ts";

/** A swarm member as its own process: serves /gossip, knows some peers, trains and gossips in a loop. Peers are learned from bootstrap URLs and from every reply (peer exchange). */
export class GossipNode {
  readonly known = new Set<string>();
  round = 0;
  url = "";
  private server?: ReturnType<typeof Bun.serve>;
  constructor(
    readonly peer: GossipPeer,
    bootstrap: string[] = [],
    private o: { local?: number; r?: () => number; key?: string } = {},
  ) {
    bootstrap.forEach((b) => this.known.add(b));
  }

  private get key() {
    return this.o.key ?? process.env.JABUTI_JOIN_KEY;
  } // the swarm shares one; without it anyone could poison the weights

  start(port = 0) {
    this.server = Bun.serve({
      port,
      fetch: async (req) => {
        if (!hasKey(req, this.key)) return new Response("join key required", { status: 401 });
        const { pathname } = new URL(req.url);
        if (req.method === "GET" && pathname === "/gossip/info") return Response.json({ id: this.peer.id, group: this.peer.group, loss: this.peer.loss, round: this.round, peers: [...this.known] });
        if (req.method !== "POST" || pathname !== "/gossip") return new Response("not found", { status: 404 });
        const theirs = new Float32Array(await req.arrayBuffer());
        if (!theirs.every(Number.isFinite)) return new Response("non-finite weights", { status: 400 }); // sanity check: do not average NaN into yourself
        let avg: Float32Array;
        try {
          avg = this.peer.mix(theirs);
        } catch (e) {
          return new Response(String((e as Error).message), { status: 400 });
        }
        const from = req.headers.get("x-from");
        if (from && from !== this.url) this.known.add(from);
        this.peer.partner = from ?? "";
        return new Response(avg as unknown as BodyInit, { headers: { "x-peers": JSON.stringify([...this.known].filter((u) => u !== from)) } });
      },
    });
    this.url = `http://localhost:${this.server.port}`;
    return this.server;
  }

  /** One round: local training, then average with one random known peer. Unreachable peers are forgotten. */
  async tick() {
    this.round++;
    this.peer.train(this.o.local ?? 1);
    const cands = [...this.known].filter((u) => u !== this.url);
    if (!cands.length) return;
    const to = cands[Math.floor((this.o.r ?? Math.random)() * cands.length)]!,
      res = await httpWire.exchange(to, this.url, this.peer.weights(), this.key);
    if (!res) {
      this.known.delete(to);
      return;
    }
    this.peer.adopt(res.avg);
    this.peer.partner = to;
    for (const p of res.peers ?? []) if (p !== this.url) this.known.add(p);
  }

  async run(rounds: number, onRound?: (n: number, loss: number) => void) {
    for (let i = 0; i < rounds; i++) {
      await this.tick();
      onRound?.(this.round, this.peer.loss);
      await Bun.sleep(0); // a peer that knows nobody never touches I/O in tick(), and would never answer the others
    }
  }
  stop() {
    this.server?.stop(true);
  }
}
