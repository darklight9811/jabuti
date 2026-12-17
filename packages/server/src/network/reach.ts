import { sign, verify, type Identity } from "../governance/index.ts";
import type { Registry } from "../identity/index.ts";
import type { Nat } from "./nat.ts";

/** A node's own claim about how to reach it, signed with its key, valid for `ttlMs`. Addresses are only handed to peers that need them (parent, or the peer being connected). */
export interface Reach { node: string; nat: Nat; addrs: string[]; relays?: string[]; at: number; ttlMs: number; sig: string }
const msg = (r: Omit<Reach, "sig">) => `jabuti-reach|${r.node}|${r.nat}|${r.addrs.join(",")}|${(r.relays ?? []).join(",")}|${r.at}|${r.ttlMs}`;
export const signReach = async (id: Identity, node: string, r: Omit<Reach, "sig" | "node" | "at" | "ttlMs"> & { at?: number; ttlMs?: number }): Promise<Reach> => {
  const full = { node, at: Date.now(), ttlMs: 300_000, ...r }; // 5 min default: stale records disappear on their own
  return { ...full, sig: await sign(id, msg(full)) };
};

/** Directory kept by the root (or any ancestor): small records, TTL, signed by the owner. The root does signalling only; connections go peer to peer or through relays. */
export class ReachDirectory {
  private recs = new Map<string, Reach>();
  constructor(private reg: Registry, private now = () => Date.now()) {}
  async put(r: Reach) {
    const n = this.reg.active(r.node);
    if (!n) throw new Error("unknown or revoked node");
    if (!(await verify(n.publicKey, msg(r), r.sig).catch(() => false))) throw new Error("bad reachability signature");
    if (Math.abs(this.now() - r.at) > r.ttlMs) throw new Error("record already expired");
    const old = this.recs.get(r.node);
    if (old && old.at >= r.at) throw new Error("older than the current record"); // no rollback to a stale address
    this.recs.set(r.node, r);
  }
  get(node: string) { const r = this.recs.get(node); return r && this.now() - r.at <= r.ttlMs && this.reg.active(node) ? r : undefined; }
  /** Relay candidates: nodes advertising the relay capability and currently fresh. */
  relays() { return [...this.recs.values()].filter((r) => this.get(r.node) && this.reg.node(r.node)?.caps?.includes("relay")).map((r) => r.node); }
}
