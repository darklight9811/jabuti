import { decodePayload, encodePayload, type Joined, type Link, type Node, type Update } from "../../distributed/index.ts";
import type { PeerProfile } from "./profile.ts";

export const sleep = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

export interface PeerStats { id: string; steps: number; bytesOut: number; bytesIn: number; drops: number; left: boolean }

/** A Link straight into a Coordinator with latency, jitter, bandwidth, packet loss, slowness and churn injected. */
export const simLink = (c: Node, p: PeerProfile, r: () => number, timeoutMs: number, stats: PeerStats): Link => {
  const wire = (bytes: number) => sleep(p.latencyMs + r() * p.jitterMs + (Number.isFinite(p.mbps) ? (bytes * 8) / (p.mbps * 1e6) * 1000 : 0));
  return {
    async join(key): Promise<Joined> {
      await wire(0);
      const j = c.join(key);
      stats.id = j.worker;
      await wire(j.update.weights.byteLength);
      stats.bytesIn += j.update.weights.byteLength;
      return j;
    },
    async push(worker, step, loss, payload, st): Promise<Update> {
      await sleep(p.slowMs);
      if (p.leaveAtStep !== undefined && stats.steps >= p.leaveAtStep) { stats.left = true; throw new Error("peer left"); }
      stats.steps++;
      let u: Update;
      if (r() < p.dropRate) { stats.drops++; await sleep(timeoutMs); u = c.update(); } // request lost: time out, resync
      else {
        const sent = payload;
        await wire(sent.bytes.length);
        stats.bytesOut += sent.bytes.length;
        u = await c.push(worker, step, loss, sent, st);
      }
      await wire(u.weights.byteLength);
      stats.bytesIn += u.weights.byteLength;
      return u;
    },
  };
};
