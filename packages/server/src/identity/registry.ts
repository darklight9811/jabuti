import { sha256, sign, verify, type Identity } from "../governance/index.ts";
import { AuditLog, type AuditEntry } from "./audit.ts";
import { can, defaultRolePolicy, type RolePolicy } from "./roles.ts";

export const nodeIdOf = (publicKey: string) => sha256(publicKey).slice(0, 32);
const rand = (n = 16) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** parent = where its updates go (a root or contributor); frozen = its parent was revoked and nobody re-attached it yet. */
export interface NodeRec { id: string; publicKey: string; role: string; sponsor?: string; parent?: string; frozen?: boolean; caps?: string[]; at: number; revoked?: number;
  /** key history: the node id stays the hash of the FIRST key; `publicKey` is the current one. Old keys verify only what they signed while valid. */
  keys?: { publicKey: string; from: number; until?: number }[];
  /** offline recovery key (public), registered ahead of time; can only revoke */ recovery?: string; lastRotation?: number }
export interface Invite { hash: string; sponsor: string; role: string; expires: number; uses: number; max: number }
/** What every pushed message carries: who, which step, hash of the payload, a nonce and a timestamp, signed together. */
export interface Signed { node: string; step: number; hash: string; nonce: string; ts: number; sig: string }
export interface State { nodes: NodeRec[]; invites: Invite[]; audit: AuditEntry[]; policy?: RolePolicy; proposals?: unknown[] }

const msgOf = (s: Omit<Signed, "sig">) => `${s.node}|${s.step}|${s.hash}|${s.nonce}|${s.ts}`;
const loginMsg = (node: string, nonce: string) => `jabuti-login|${node}|${nonce}`;

/** Client side: sign (step, payload hash). */
export const signMessage = async (id: Identity, step: number, payload: Uint8Array | string, node = nodeIdOf(id.publicKey)): Promise<Signed> => {
  const m = { node, step, hash: sha256(payload), nonce: rand(8), ts: Date.now() };
  return { ...m, sig: await sign(id, msgOf(m)) };
};
export const answerChallenge = (id: Identity, nonce: string, node = nodeIdOf(id.publicKey)) => sign(id, loginMsg(node, nonce));
const rotateMsg = (node: string, newKey: string, at: number) => `jabuti-rotate|${node}|${newKey}|${at}`;
const emergencyMsg = (node: string, effectiveAt: number) => `jabuti-emergency|${node}|${effectiveAt}`;
/** Client side of a rotation: the old key authorises the new one, the new key proves it holds itself. */
export const signRotation = async (oldKey: Identity, newKey: Identity, node: string, at = Date.now()) => ({ node, newKey: newKey.publicKey, at, sigOld: await sign(oldKey, rotateMsg(node, newKey.publicKey, at)), sigNew: await sign(newKey, rotateMsg(node, newKey.publicKey, at)) });
export const signEmergency = (recovery: Identity, node: string, effectiveAt: number) => sign(recovery, emergencyMsg(node, effectiveAt));
export const signRecoveryRegistration = (current: Identity, node: string, recoveryPub: string) => sign(current, `jabuti-recovery|${node}|${recoveryPub}`);

export interface Options { skewMs?: number; sessionMs?: number; challengeMs?: number; /** requests per node per minute; 0 = unlimited */ ratePerMin?: number; now?: () => number }

/** Who is allowed to talk to this node: registered Ed25519 identities, sessions, invites, revocations, replay protection. Every decision lands in the audit log. */
export class Registry {
  readonly nodes = new Map<string, NodeRec>();
  readonly invites = new Map<string, Invite>();
  readonly audit: AuditLog;
  policy: RolePolicy;
  /** quorum proposals (see quorum.ts), persisted with the rest */ readonly proposals: any[];
  private challenges = new Map<string, number>();
  private sessions = new Map<string, { node: string; exp: number }>();
  private seen = new Map<string, number>(); // `${node}|${nonce}` -> ts
  private hits = new Map<string, number[]>();
  private o: Required<Options>;

  constructor(state?: Partial<State>, o: Options = {}, onChange?: (s: State) => void) {
    this.o = { skewMs: 60_000, sessionMs: 3_600_000, challengeMs: 60_000, ratePerMin: 600, now: Date.now, ...o };
    for (const n of state?.nodes ?? []) this.nodes.set(n.id, n);
    for (const i of state?.invites ?? []) this.invites.set(i.hash, i);
    this.proposals = state?.proposals ?? [];
    this.policy = structuredClone({ ...defaultRolePolicy, ...state?.policy }); // own copy: policy edits must not leak into the defaults
    this.audit = new AuditLog(state?.audit ?? [], () => onChange?.(this.toJSON()));
    this.onChange = onChange;
  }
  private onChange?: (s: State) => void;
  toJSON(): State { return { nodes: [...this.nodes.values()], invites: [...this.invites.values()], audit: this.audit.entries, policy: this.policy, proposals: this.proposals }; }
  private save() { this.onChange?.(this.toJSON()); }
  private reject(reason: string, node?: string): never { this.audit.append("rejected", { reason }, node); throw new Error(reason); }

  /** First root of a fresh network. Refuses once any node exists. */
  bootstrap(publicKey: string, role = "root") {
    if (this.nodes.size) throw new Error("already bootstrapped");
    return this.add(publicKey, role, undefined);
  }
  private add(publicKey: string, role: string, sponsor?: string) {
    const rec: NodeRec = { id: nodeIdOf(publicKey), publicKey, role, sponsor, ...(sponsor ? { parent: sponsor } : {}), at: this.o.now() };
    if (this.nodes.has(rec.id)) throw new Error("node already registered");
    this.nodes.set(rec.id, rec);
    this.audit.append("join", { role, sponsor }, rec.id);
    this.save();
    return rec;
  }
  node(id: string) { return this.nodes.get(id); }
  active(id: string) { const n = this.nodes.get(id); return n && !n.revoked ? n : undefined; }
  /** Sponsor chain from a node up to the root: who vouched for whom. */
  chain(id: string) { const out: string[] = []; for (let n = this.nodes.get(id); n; n = n.sponsor ? this.nodes.get(n.sponsor) : undefined) { out.push(n.id); if (out.length > 64) break; } return out; }

  // --- invites: single-use or limited, expiring, bound to a role and a sponsor ---
  invite(sponsor: string, role: string, o: { ttlMs?: number; uses?: number } = {}) {
    const s = this.active(sponsor);
    if (!s) this.reject("sponsor is not an active node", sponsor);
    if (!can(s, `invite.${role}` as "invite.root", this.policy, { grantRole: role })) this.reject(`${s.role} may not grant role ${role}`, sponsor);
    if (role === "contributor" && s.role === "contributor" && !can(s, "orchestrate", this.policy)) this.reject("a contributor needs the orchestrate capability to accept sub-contributors", sponsor);
    if (this.children(sponsor).length + this.openInvites(sponsor) >= (this.policy.quotas[s.role]?.maxChildren ?? 0)) this.reject("child limit reached", sponsor);
    if (role !== "receiver" && this.depth(sponsor) + 1 > this.policy.maxDepth) this.reject("tree depth limit reached", sponsor);
    const token = rand(16), inv: Invite = { hash: sha256(token), sponsor, role, expires: this.o.now() + (o.ttlMs ?? 86_400_000), uses: 0, max: o.uses ?? 1 };
    this.invites.set(inv.hash, inv);
    this.audit.append("invite", { role, max: inv.max, expires: inv.expires }, sponsor);
    this.save();
    return token;
  }
  /** The invitee proves it holds the key by signing the token. */
  async join(token: string, publicKey: string, sig: string) {
    const inv = this.invites.get(sha256(token));
    if (!inv) this.reject("unknown invite");
    if (inv.expires < this.o.now()) this.reject("invite expired", inv.sponsor);
    if (inv.uses >= inv.max) this.reject("invite already used", inv.sponsor);
    if (!this.active(inv.sponsor)) this.reject("sponsor was revoked", inv.sponsor);
    if (!(await verify(publicKey, `jabuti-join|${token}`, sig).catch(() => false))) this.reject("bad join signature");
    inv.uses++;
    return this.add(publicKey, inv.role, inv.sponsor);
  }

  // --- key rotation and recovery ---
  /** Replace a node's key. Needs both signatures, a time later than the last rotation (replays fail) and a key never used before. Old key stops working for new messages. */
  async rotate(r: { node: string; newKey: string; at: number; sigOld: string; sigNew: string }) {
    const n = this.active(r.node);
    if (!n) this.reject("unknown or revoked node", r.node);
    if (Math.abs(this.o.now() - r.at) > this.o.skewMs) this.reject("stale rotation", r.node);
    if (r.at <= (n.lastRotation ?? 0)) this.reject("replayed rotation", r.node);
    if ((n.keys ?? []).some((k) => k.publicKey === r.newKey) || n.publicKey === r.newKey) this.reject("key was already used by this node", r.node);
    const m = rotateMsg(r.node, r.newKey, r.at);
    if (!(await verify(n.publicKey, m, r.sigOld).catch(() => false))) this.reject("rotation not signed by the current key", r.node);
    if (!(await verify(r.newKey, m, r.sigNew).catch(() => false))) this.reject("new key did not sign the rotation", r.node);
    n.keys = [...(n.keys ?? [{ publicKey: n.publicKey, from: n.at }]).map((k) => (k.until ? k : { ...k, until: r.at })), { publicKey: r.newKey, from: r.at }];
    n.publicKey = r.newKey; n.lastRotation = r.at;
    for (const [t, s] of this.sessions) if (s.node === n.id) this.sessions.delete(t); // sessions are re-established with the new key
    this.audit.append("rotate", { newKey: r.newKey, at: r.at }, n.id);
    this.save();
  }
  /** Old signatures stay checkable: does `sig` verify under whichever key the node held at time `at`? */
  async verifyPast(node: string, msg: string, sig: string, at: number) {
    const n = this.nodes.get(node);
    if (!n) return false;
    const keys = n.keys ?? [{ publicKey: n.publicKey, from: n.at }], k = keys.find((x) => x.from <= at && (x.until === undefined || at < x.until));
    return !!k && (await verify(k.publicKey, msg, sig).catch(() => false));
  }
  async setRecovery(node: string, recoveryPub: string, sig: string) {
    const n = this.active(node);
    if (!n || !(await verify(n.publicKey, `jabuti-recovery|${node}|${recoveryPub}`, sig).catch(() => false))) this.reject("recovery registration not signed by the current key", node);
    n.recovery = recoveryPub;
    this.audit.append("recovery-key", { recoveryPub }, node);
    this.save();
  }
  /** Compromise: the owner's offline recovery key revokes the node from `effectiveAt` on. Everything it signed since is returned as suspect. */
  async emergencyRevoke(node: string, effectiveAt: number, sig: string) {
    const n = this.nodes.get(node);
    if (!n?.recovery) this.reject("no recovery key registered", node);
    if (!(await verify(n.recovery, emergencyMsg(node, effectiveAt), sig).catch(() => false))) this.reject("bad recovery signature", node);
    return this.revoke(node, node, this.o.now() - effectiveAt, `emergency since ${effectiveAt}`);
  }
  /** Capabilities beyond the role (granted by a root or by quorum policy). Taking "orchestrate" away freezes or re-parents the contributors below it. */
  grant(id: string, cap: string, by: string) { const n = this.active(id); if (!n) throw new Error("unknown node"); n.caps = [...new Set([...(n.caps ?? []), cap])]; this.audit.append("grant", { cap }, id); this.audit.append("granted", { by, cap }, id); this.save(); }
  ungrant(id: string, cap: string, by: string) {
    const n = this.active(id); if (!n) throw new Error("unknown node");
    n.caps = (n.caps ?? []).filter((c) => c !== cap);
    if (cap === "orchestrate") for (const c of this.children(id).filter((x) => x.role === "contributor")) this.orphan(c, n);
    this.audit.append("ungrant", { cap, by }, id); this.save();
  }
  private orphan(c: NodeRec, from: NodeRec) {
    if (this.policy.onRevoke === "reparent" && from.parent && this.active(from.parent)) { c.parent = from.parent; this.audit.append("reparent", { to: from.parent, reason: "parent lost orchestrate" }, c.id); } else { c.frozen = true; this.audit.append("frozen", { reason: "parent lost orchestrate" }, c.id); }
  }
  roots() { return [...this.nodes.values()].filter((n) => n.role === "root" && !n.revoked); }

  // --- topology ---
  children(id: string) { return [...this.nodes.values()].filter((n) => n.parent === id && !n.revoked); }
  private openInvites(sponsor: string) { return [...this.invites.values()].filter((i) => i.sponsor === sponsor && i.uses < i.max && i.expires > this.o.now()).reduce((a, i) => a + (i.max - i.uses), 0); }
  depth(id: string) { let d = 0; for (let n = this.nodes.get(id); n?.parent; n = this.nodes.get(n.parent)) if (++d > 64) break; return d; }
  inBranch(root: string, id: string) { for (let n = this.nodes.get(id), i = 0; n && i < 64; n = n.parent ? this.nodes.get(n.parent) : undefined, i++) if (n.id === root) return true; return false; }
  /** Move a subtree under another contributor/root. Refuses cycles, receivers as parents, the depth limit and full parents. */
  reparent(id: string, to: string, by: string) {
    const n = this.nodes.get(id), p = this.active(to);
    if (!n || n.role === "root") throw new Error("cannot re-parent that node");
    if (!p || p.role === "receiver") throw new Error("new parent must be an active root or contributor");
    if (this.inBranch(id, to)) throw new Error("would create a cycle");
    if (n.role === "contributor" && p.role === "contributor" && !can(p, "orchestrate", this.policy)) throw new Error("new parent lacks the orchestrate capability");
    if (this.depth(to) + 1 > this.policy.maxDepth) throw new Error("tree depth limit reached");
    if (this.children(to).length >= (this.policy.quotas[p.role]?.maxChildren ?? 0)) throw new Error("child limit reached");
    n.parent = to; n.frozen = false;
    this.audit.append("reparent", { to }, id);
    this.audit.append("reparented", { by }, id);
    this.save();
  }

  // --- login: challenge-response -> short-lived session token ---
  challenge() { const n = rand(16); this.challenges.set(n, this.o.now() + this.o.challengeMs); return n; }
  async login(node: string, nonce: string, sig: string) {
    const exp = this.challenges.get(nonce);
    this.challenges.delete(nonce); // single use, win or lose
    if (!exp || exp < this.o.now()) this.reject("challenge unknown or expired", node);
    const n = this.active(node);
    if (!n) this.reject("unknown or revoked node", node);
    if (!(await verify(n.publicKey, loginMsg(node, nonce), sig).catch(() => false))) this.reject("bad login signature", node);
    const token = rand(24);
    this.sessions.set(token, { node, exp: this.o.now() + this.o.sessionMs });
    this.audit.append("login", {}, node);
    return token;
  }
  session(token: string | null | undefined) {
    const s = token ? this.sessions.get(token) : undefined;
    if (!s || s.exp < this.o.now() || !this.active(s.node)) { if (token) this.sessions.delete(token); return undefined; }
    return this.nodes.get(s.node);
  }

  // --- signed messages ---
  /** Verify a pushed message against its payload; returns the node. Rejects replays, stale timestamps, revoked or unknown nodes, bad signatures, floods. */
  async check(s: Signed, payload: Uint8Array | string) {
    const now = this.o.now(), n = this.active(s.node);
    if (!n) this.reject("unknown or revoked node", s.node);
    if (Math.abs(now - s.ts) > this.o.skewMs) this.reject("stale or future timestamp", s.node);
    if (sha256(payload) !== s.hash) this.reject("payload does not match signed hash", s.node);
    for (const [k, t] of this.seen) if (now - t > 2 * this.o.skewMs) this.seen.delete(k); // forget what can no longer replay
    const key = `${s.node}|${s.nonce}`;
    if (this.seen.has(key)) this.reject("replayed message", s.node);
    if (!(await verify(n.publicKey, msgOf(s), s.sig).catch(() => false))) this.reject("bad signature", s.node);
    this.seen.set(key, s.ts);
    const limit = this.policy.quotas[n.role]?.ratePerMin ?? this.o.ratePerMin;
    if (limit) {
      const h = (this.hits.get(s.node) ?? []).filter((t) => now - t < 60_000);
      h.push(now);
      this.hits.set(s.node, h);
      if (h.length > limit) this.reject("rate limit exceeded", s.node);
    }
    return n;
  }

  /** Revoke a node: its sessions die, further messages are rejected, and updates it signed recently are returned so they can be reviewed. */
  revoke(id: string, by: string, windowMs = 3_600_000, why = "") {
    const n = this.nodes.get(id);
    if (!n) throw new Error("unknown node");
    n.revoked = this.o.now();
    for (const c of this.children(id)) { // orphans: attach to the revoked node's parent, or freeze until a root decides
      if (this.policy.onRevoke === "reparent" && n.parent && this.active(n.parent)) { c.parent = n.parent; this.audit.append("reparent", { to: n.parent, reason: "parent revoked" }, c.id); } else { c.frozen = true; this.audit.append("frozen", { reason: "parent revoked" }, c.id); }
    }
    for (const [t, s] of this.sessions) if (s.node === id) this.sessions.delete(t);
    const flagged = [...this.seen].filter(([k, t]) => k.startsWith(`${id}|`) && n.revoked! - t <= windowMs).length;
    this.audit.append("revoke", { flaggedRecentUpdates: flagged, ...(why ? { why } : {}) }, by);
    this.audit.append("revoked", { by }, id);
    this.save();
    return { flagged };
  }
}
