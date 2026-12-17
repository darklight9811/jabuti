import { sha256, sign, verify, type Identity } from "../governance/index.ts";
import type { Registry } from "./registry.ts";

/** Actions that change who rules or what ships need k roots. Anything not listed stays single-root. */
export const CRITICAL = ["checkpoint.publish", "release.approve", "root.add", "root.remove", "root.revoke", "root.recover", "quorum.set", "policy.set"] as const;
export type Critical = (typeof CRITICAL)[number];

export interface Vote { node: string; approve: boolean; sig: string; /** vouched for by an authenticated session instead of a detached signature */ attested?: boolean }
export interface Proposal { id: string; action: Critical; params: Record<string, unknown>; by: string; at: number; expires: number; votes: Vote[]; status: "pending" | "approved" | "rejected" | "expired" | "applied"; need: number }

export interface QuorumPolicy { k: number; expiresMs: number; recoveryDelayMs: number }
export const defaultQuorum: QuorumPolicy = { k: 1, expiresMs: 7 * 86_400_000, recoveryDelayMs: 7 * 86_400_000 };

const voteMsg = (p: Pick<Proposal, "id" | "action" | "params" | "expires">, approve: boolean) => `jabuti-vote|${p.id}|${sha256(JSON.stringify([p.action, p.params, p.expires]))}|${approve ? "yes" : "no"}`;
/** Client side of a vote. */
export const signVote = (id: Identity, p: Pick<Proposal, "id" | "action" | "params" | "expires">, approve = true) => sign(id, voteMsg(p, approve));

/** Proposals collect signatures from distinct, active roots; at k approvals a proposal is approved and its effect is applied deterministically (same inputs, same registry). */
export class Quorum {
  constructor(readonly reg: Registry, private now = () => Date.now()) {}
  get proposals(): Proposal[] { return this.reg.proposals; }
  get policy(): QuorumPolicy { return { ...defaultQuorum, ...(this.reg.policy as { quorum?: Partial<QuorumPolicy> }).quorum }; }
  isCritical(action: string) { return (CRITICAL as readonly string[]).includes(action) && this.policy.k > 1; }

  /** Roots needed. Recovery (the lock-out path) needs every remaining root, and is only allowed while fewer than k roots are left. */
  private needFor(action: Critical) { return action === "root.recover" ? Math.max(1, this.reg.roots().length) : this.policy.k; }

  propose(by: string, action: Critical, params: Record<string, unknown> = {}) {
    const n = this.reg.active(by);
    if (!n || n.role !== "root") throw new Error("only a root can propose");
    if (!(CRITICAL as readonly string[]).includes(action)) throw new Error(`${action} is not a critical action`);
    if (action === "root.recover" && this.reg.roots().length >= this.policy.k) throw new Error("recovery is only for a lost quorum (fewer than k active roots)");
    const at = this.now(), p: Proposal = { id: sha256(`${by}|${action}|${JSON.stringify(params)}|${at}|${this.proposals.length}`).slice(0, 12), action, params, by, at, expires: at + this.policy.expiresMs, votes: [], status: "pending", need: this.needFor(action) };
    this.proposals.push(p);
    this.reg.audit.append("propose", { id: p.id, action, params }, by);
    return p;
  }
  get(id: string) { const p = this.proposals.find((x) => x.id === id); if (!p) throw new Error("no such proposal"); if (p.status === "pending" && this.now() > p.expires) p.status = "expired"; return p; }

  /** Add a vote. Duplicates, non-roots, bad signatures and late votes are refused. Returns the proposal; applies it when the threshold is met (and the time lock passed for recovery). */
  async vote(id: string, node: string, approve: boolean, sig: string, attested = false) {
    const p = this.get(id), n = this.reg.active(node);
    if (p.status !== "pending") throw new Error(`proposal is ${p.status}`);
    if (!n || n.role !== "root") throw new Error("only active roots can vote");
    if (p.votes.some((v) => v.node === node)) throw new Error("already voted");
    if (!attested && !(await verify(n.publicKey, voteMsg(p, approve), sig).catch(() => false))) throw new Error("bad vote signature");
    p.votes.push({ node, approve, sig, ...(attested ? { attested } : {}) });
    this.reg.audit.append("vote", { id, approve, attested }, node);
    return this.settle(p);
  }

  private settle(p: Proposal) {
    const yes = p.votes.filter((v) => v.approve && this.reg.active(v.node)?.role === "root").length, no = p.votes.filter((v) => !v.approve).length, roots = this.reg.roots().length;
    if (no > Math.max(0, roots - p.need)) { p.status = "rejected"; this.reg.audit.append("rejected-proposal", { id: p.id }, p.by); }
    else if (yes >= p.need && (p.action !== "root.recover" || this.now() - p.at >= this.policy.recoveryDelayMs)) { p.status = "approved"; this.reg.audit.append("approved", { id: p.id, action: p.action }, p.by); this.apply(p); }
    return p;
  }
  /** A recovery that reached its votes early is applied by calling this after the time lock. */
  retry(id: string) { const p = this.get(id); return p.status === "pending" ? this.settle(p) : p; }

  private apply(p: Proposal) {
    const R = this.reg, node = String(p.params.node ?? "");
    switch (p.action) {
      case "root.add": { const n = R.active(node); if (!n) throw new Error("unknown node"); n.role = "root"; R.audit.append("role", { role: "root", via: p.id }, node); break; }
      case "root.recover": { const n = R.active(node); if (!n) throw new Error("unknown node"); n.role = "root"; R.audit.append("role", { role: "root", via: p.id, recovery: true }, node); break; }
      case "root.remove": {
        const n = R.nodes.get(node);
        if (!n || n.role !== "root") throw new Error("not a root");
        if (R.roots().length - 1 < this.policy.k) throw new Error("removing this root would leave fewer than k roots (use root.recover or lower k first)");
        n.role = "contributor"; R.audit.append("role", { role: "contributor", via: p.id }, node); break;
      }
      case "root.revoke": { // compromised root: revoked by the others; its later messages and checkpoint votes stop counting
        const n = R.nodes.get(node);
        if (!n || n.role !== "root") throw new Error("not a root");
        R.revoke(node, p.by, 24 * 3_600_000, `quorum ${p.id}`); break;
      }
      case "quorum.set": {
        const k = Number(p.params.k);
        if (!Number.isInteger(k) || k < 1 || k > R.roots().length) throw new Error("k must be between 1 and the number of roots");
        (R.policy as { quorum?: QuorumPolicy }).quorum = { ...this.policy, k }; R.audit.append("quorum", { k, via: p.id }); break;
      }
      case "policy.set": R.policy = { ...R.policy, ...(p.params.policy as object) }; R.audit.append("policy", { via: p.id }); break;
      default: break; // checkpoint.publish / release.approve: the approval itself is the effect, consumers call approvedFor()
    }
    p.status = "applied";
  }
  /** Has a critical action with exactly these params been approved? Consumers (publish, release gate) call this. */
  approvedFor(action: Critical, params: Record<string, unknown>) { return this.proposals.some((p) => p.action === action && p.status === "applied" && JSON.stringify(p.params) === JSON.stringify(params)); }
}
