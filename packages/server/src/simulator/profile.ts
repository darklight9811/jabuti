export type Behavior = "honest" | "flip" | "noise" | "zero" | "nan";

/** One simulated peer. Defaults are an ideal datacentre node. */
export interface PeerProfile {
  latencyMs: number; jitterMs: number;
  /** probability that a push is lost; the peer notices after timeoutMs and carries on with fresh weights */
  dropRate: number;
  /** link speed; Infinity = free transfer */
  mbps: number;
  /** extra compute time per step (slow device) */
  slowMs: number;
  behavior: Behavior;
  /** peer disappears after this many pushes */
  leaveAtStep?: number;
}

export const peer = (p: Partial<PeerProfile> = {}): PeerProfile => ({ latencyMs: 0, jitterMs: 0, dropRate: 0, mbps: Infinity, slowMs: 0, behavior: "honest", ...p });
