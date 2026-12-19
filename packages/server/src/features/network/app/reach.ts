import type { Nat } from "./nat.ts";

/** A node's own claim about how to reach it, valid for `ttlMs`. Addresses are only handed to peers that need them (parent, or the peer being connected). */
export interface Reach {
  node: string;
  nat: Nat;
  addrs: string[];
  relays?: string[];
  /** capabilities, e.g. "relay" */ caps?: string[];
  at: number;
  ttlMs: number;
}

/** Directory kept by the coordinator (or any ancestor): small records with a TTL. It does signalling only; connections go peer to peer or through relays. */
export class ReachDirectory {
  private recs = new Map<string, Reach>();
  constructor(private now = () => Date.now()) {}
  put(r: Omit<Reach, "at" | "ttlMs"> & { at?: number; ttlMs?: number }) {
    const full: Reach = { at: this.now(), ttlMs: 300_000, ...r }; // 5 min default: stale records disappear on their own
    const old = this.recs.get(full.node);
    if (old && old.at >= full.at) throw new Error("older than the current record"); // no rollback to a stale address
    this.recs.set(full.node, full);
  }
  get(node: string) {
    const r = this.recs.get(node);
    return r && this.now() - r.at <= r.ttlMs ? r : undefined;
  }
  /** Relay candidates: nodes advertising the relay capability and currently fresh. */
  relays() {
    return [...this.recs.values()].filter((r) => this.get(r.node) && r.caps?.includes("relay")).map((r) => r.node);
  }
}
