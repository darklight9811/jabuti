import { sleep } from "../../simulator/domain/link.ts";
import { bench } from "../../bench/index.ts";
import { joinHeaders } from "../../auth/index.ts";
import type { GossipPeer } from "./peer.ts";

/** How one peer reaches another. Returns the averaged weights, or null if the other side is gone / lost the message. */
export interface Wire {
  exchange(to: string, from: string, w: Float32Array, key?: string): Promise<{ avg: Float32Array; peers?: string[] } | null>;
}

/** In-process wire with latency and packet loss, for the simulator and the studio. */
export const memWire = (peers: Map<string, GossipPeer>, o: { latencyMs?: number; dropRate?: number; r: () => number }): Wire => ({
  async exchange(to, _from, w) {
    await sleep(o.latencyMs ?? 0);
    const t = peers.get(to);
    if (!t?.alive || o.r() < (o.dropRate ?? 0)) return null;
    bench.count("net.bytes.out", w.byteLength);
    const avg = t.mix(w);
    bench.count("net.bytes.in", avg.byteLength);
    return { avg };
  },
});

const f32 = (b: ArrayBuffer) => new Float32Array(b);

/** Real HTTP between real processes: POST our weights to `<to>/gossip`, get the midpoint back, learn more peers from the reply. */
export const httpWire: Wire = {
  async exchange(to, from, w, key) {
    try {
      const r = await fetch(`${to}/gossip`, { method: "POST", body: w as unknown as BodyInit, headers: { ...joinHeaders(key), "x-from": from }, signal: AbortSignal.timeout(10_000) });
      if (r.status === 401) console.warn(`${to} refused the join key: every peer of a swarm needs the same JABUTI_JOIN_KEY`);
      if (!r.ok) return null;
      bench.count("net.bytes.out", w.byteLength);
      const avg = f32(await r.arrayBuffer());
      bench.count("net.bytes.in", avg.byteLength);
      return { avg, peers: JSON.parse(r.headers.get("x-peers") ?? "[]") };
    } catch {
      return null;
    }
  },
};
