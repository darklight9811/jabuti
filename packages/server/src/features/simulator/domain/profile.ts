/** One simulated peer. Defaults are an ideal datacentre node. */
export interface PeerProfile {
  latencyMs: number;
  jitterMs: number;
  /** probability that a push is lost; the peer notices after timeoutMs and carries on with fresh weights */
  dropRate: number;
  /** link speed; Infinity = free transfer */
  mbps: number;
  /** extra compute time per step (slow device) */
  slowMs: number;
  /** peer disappears after this many pushes */
  leaveAtStep?: number;
  /** a bad actor: what it does to the update it sends (random = noise of the same size, scaled = x10, signflip = the opposite direction) */
  attack?: "random" | "scaled" | "signflip";
}

export const peer = (p: Partial<PeerProfile> = {}): PeerProfile => ({ latencyMs: 0, jitterMs: 0, dropRate: 0, mbps: Infinity, slowMs: 0, ...p });
