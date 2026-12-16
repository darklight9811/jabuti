import { decodePayload, encodePayload, type Coordinator, type Joined, type Link, type Update } from "../distributed/index.ts";
import { randn } from "../tensor/index.ts";
import type { PeerProfile } from "./profile.ts";

const sleep = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

export interface PeerStats { id: string; steps: number; bytesOut: number; bytesIn: number; drops: number; left: boolean; behavior: string }

/** What a malicious peer sends instead of its honest gradient. */
export const corrupt = (g: Float32Array, kind: PeerProfile["behavior"], r: () => number) => {
  if (kind === "honest") return g;
  const out = new Float32Array(g.length);
  if (kind === "flip") for (let i = 0; i < g.length; i++) out[i] = -g[i]!;
  else if (kind === "noise") { let s = 0; for (const x of g) s += x * x; const std = Math.sqrt(s / g.length) * 10 || 1; for (let i = 0; i < g.length; i++) out[i] = randn(r) * std; }
  else if (kind === "nan") out.fill(NaN);
  return out; // "zero": all zeros
};

/** A Link straight into a Coordinator with latency, jitter, bandwidth, packet loss, slowness, churn and cheating injected. */
export const simLink = (c: Coordinator, p: PeerProfile, r: () => number, timeoutMs: number, stats: PeerStats): Link => {
  const wire = (bytes: number) => sleep(p.latencyMs + r() * p.jitterMs + (Number.isFinite(p.mbps) ? (bytes * 8) / (p.mbps * 1e6) * 1000 : 0));
  return {
    async join(): Promise<Joined> {
      await wire(0);
      const j = c.join();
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
        const sent = p.behavior === "honest" ? payload : encodePayload("f32", corrupt(decodePayload(payload), p.behavior, r));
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
