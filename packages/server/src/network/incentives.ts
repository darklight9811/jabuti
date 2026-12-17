import { sha256, sign, verify, type Identity } from "../governance/index.ts";
import { AuditLog } from "../identity/index.ts";
import { PROFILES } from "../root/budget.ts";

// ---------- receipts: both endpoints sign what the relay carried ----------
/** Both ends of a circuit sign (circuit, relay, window, bytes they saw). Credit is granted only when both signatures exist and the counts agree within tolerance. */
export interface Receipt { circuit: string; relay: string; a: string; b: string; from: number; to: number; bytes: number }
const rmsg = (r: Receipt) => `jabuti-receipt|${r.circuit}|${r.relay}|${r.a}|${r.b}|${r.from}|${r.to}|${r.bytes}`;
export const signReceipt = (id: Identity, r: Receipt) => sign(id, rmsg(r));

export interface Account { earned: number; used: number }
/** Hash-chained credit ledger (bytes relayed vs bytes used per node). Non-monetary; `hook` lets a payment scheme observe credits later without changing the protocol. */
export class CreditLedger {
  readonly log = new AuditLog();
  readonly accounts = new Map<string, Account>();
  private seen = new Set<string>();
  /** credit earned per sponsor tree is capped so a farm of sybil relays under one sponsor cannot mint credit */
  constructor(private o: { tolerance?: number; sponsorCap?: number; sponsorOf?: (node: string) => string | undefined; keyOf: (node: string) => string | undefined; hook?: (e: { relay: string; bytes: number }) => void }) {}
  private acct(n: string) { let a = this.accounts.get(n); if (!a) this.accounts.set(n, (a = { earned: 0, used: 0 })); return a; }
  async redeem(rA: Receipt, sigA: string, rB: Receipt, sigB: string) {
    const no = (why: string) => { this.log.append("receipt-rejected", { why, circuit: rA.circuit }, rA.relay); throw new Error(why); };
    const keyA = this.o.keyOf(rA.a), keyB = this.o.keyOf(rA.b), tol = this.o.tolerance ?? 0.05;
    if (!keyA || !keyB) no("unknown endpoint");
    if (rA.circuit !== rB.circuit || rA.relay !== rB.relay || rA.a !== rB.a || rA.b !== rB.b || rA.from !== rB.from || rA.to !== rB.to) no("receipts describe different circuits");
    if (rA.relay === rA.a || rA.relay === rA.b || rA.a === rA.b) no("relay and endpoints must be different nodes");
    if (!(await verify(keyA!, rmsg(rA), sigA).catch(() => false)) || !(await verify(keyB!, rmsg(rB), sigB).catch(() => false))) no("bad endpoint signature");
    if (Math.abs(rA.bytes - rB.bytes) > tol * Math.max(rA.bytes, rB.bytes, 1)) no("endpoints disagree about the bytes carried"); // inflated or fake counts do not match
    const id = sha256(`${rA.circuit}|${rA.from}|${rA.to}`);
    if (this.seen.has(id)) no("receipt already redeemed");
    const bytes = Math.min(rA.bytes, rB.bytes), sp = this.o.sponsorOf?.(rA.relay) ?? rA.relay;
    if (this.o.sponsorCap) {
      const total = [...this.accounts].filter(([n]) => (this.o.sponsorOf?.(n) ?? n) === sp).reduce((s, [, a]) => s + a.earned, 0);
      if (total + bytes > this.o.sponsorCap) no("sponsor tree credit cap reached");
    }
    this.seen.add(id);
    this.acct(rA.relay).earned += bytes; this.acct(rA.a).used += bytes / 2; this.acct(rA.b).used += bytes / 2;
    this.log.append("credit", { circuit: rA.circuit, bytes, a: rA.a, b: rA.b }, rA.relay);
    this.o.hook?.({ relay: rA.relay, bytes });
    return bytes;
  }
  /** Reciprocity: nodes that used more than they gave are expected to relay when able; those who cannot (strict NAT) get a fair-use allowance. */
  standing(node: string, canRelay: boolean, allowance = 50 * 2 ** 20) { const a = this.acct(node); return { ...a, deficit: Math.max(0, a.used - a.earned), ok: canRelay ? a.used - a.earned <= allowance * 4 : a.used <= allowance * 20 || a.earned > 0 }; }
}

// ---------- relay settings and admission ----------
export interface RelaySettings { maxMbps: number; monthlyCapGB: number; maxCircuits: number; /** UTC hours [from, to) allowed; undefined = always */ hours?: [number, number]; scope: "network" | "subtree"; subtreeOf?: string; perSubtreeShare: number }
export const defaultSettings: RelaySettings = { maxMbps: 20, monthlyCapGB: 200, maxCircuits: 32, scope: "network", perSubtreeShare: 0.25 };

export type Refusal = { code: 403 | 429 | 507 | 503; why: string };
/** Admission with clear codes so clients fail over fast. `usage` is what this relay carried this month / now. */
export const admit = (s: RelaySettings, req: { from: string; to: string; fromTree: string; inSubtree: (n: string) => boolean }, st: { circuits: number; monthBytes: number; byTree: Map<string, number>; hourUtc: number; suspended: Set<string>; throttled: Set<string> }): Refusal | null => {
  if (st.suspended.has(req.from) || st.suspended.has(req.to)) return { code: 403, why: "node suspended" };
  if (s.scope === "subtree" && (!req.inSubtree(req.from) || !req.inSubtree(req.to))) return { code: 403, why: "relay serves its own subtree only" };
  if (s.hours && !(st.hourUtc >= s.hours[0] && st.hourUtc < s.hours[1])) return { code: 503, why: "outside the relay's hours" };
  if (st.monthBytes >= s.monthlyCapGB * 1e9) return { code: 507, why: "monthly bandwidth cap reached" };
  if (st.circuits >= s.maxCircuits) return { code: 429, why: "relay busy" };
  if (st.throttled.has(req.from)) return { code: 429, why: "node is throttled" };
  const share = (st.byTree.get(req.fromTree) ?? 0) / Math.max(1, st.circuits);
  if (st.circuits >= 4 && share >= s.perSubtreeShare) return { code: 429, why: "subtree quota on this relay" }; // one heavy user or subtree cannot consume the relay
  return null;
};

// ---------- selection ----------
export interface Candidate { id: string; mbps: number; rttMs: number; reputation: number; load: number /* 0..1 */; tree?: string }
/** Weighted random choice (not argmax) over capacity, latency, reputation and low load, so one relay does not become a hot spot or an eclipse target. Returns up to `n` distinct relays, preferring independent trees. */
export const selectRelays = (c: Candidate[], n: number, r: () => number, avoidTrees: string[] = []) => {
  const w = (x: Candidate) => Math.max(0, x.reputation) * Math.sqrt(x.mbps) * (1 - Math.min(0.95, x.load)) / (1 + x.rttMs / 100) * (x.tree && avoidTrees.includes(x.tree) ? 0.1 : 1);
  const pool = [...c], out: Candidate[] = [];
  while (out.length < n && pool.length) {
    const ws = pool.map(w), t = ws.reduce((a, b) => a + b, 0);
    if (t <= 0) break;
    let u = r() * t, i = 0;
    for (; i < pool.length - 1 && (u -= ws[i]!) > 0; i++);
    const [pick] = pool.splice(i, 1);
    out.push(pick!);
    if (pick!.tree) avoidTrees = [...avoidTrees, pick!.tree]; // next picks come from other sponsor trees where possible
  }
  return out;
};

// ---------- fair queuing ----------
export type Class = "control" | "delta" | "bulk";
const WEIGHT: Record<Class, number> = { control: 8, delta: 3, bulk: 1 };
/** Weighted round robin over circuits and priority classes; per-circuit byte cap per round. Bulk is refused outright when a direct/seeder path exists. */
export class FairQueue {
  private q = new Map<string, { cls: Class; bytes: number }[]>();
  constructor(private perCircuitRound = 64 * 1024) {}
  push(circuit: string, cls: Class, bytes: number, directPathExists = false) {
    if (cls === "bulk" && directPathExists) throw new Error("bulk transfers must use a direct or seeder path");
    const l = this.q.get(circuit) ?? []; l.push({ cls, bytes }); this.q.set(circuit, l);
  }
  /** One scheduling round: returns what was sent, in order. */
  round(budget: number) {
    const sent: { circuit: string; cls: Class; bytes: number }[] = [];
    for (const cls of ["control", "delta", "bulk"] as Class[]) {
      let share = (budget * WEIGHT[cls]) / (WEIGHT.control + WEIGHT.delta + WEIGHT.bulk);
      // round robin: one item per circuit per pass, so a busy circuit cannot starve the others (the last item may overshoot the share slightly)
      const used = new Map<string, number>();
      for (let moved = true; moved && share > 0;) {
        moved = false;
        for (const [circuit, items] of this.q) {
          const i = items.findIndex((x) => x.cls === cls);
          if (share <= 0 || i < 0 || (used.get(circuit) ?? 0) >= this.perCircuitRound) continue;
          const [it] = items.splice(i, 1); used.set(circuit, (used.get(circuit) ?? 0) + it!.bytes); share -= it!.bytes; moved = true; sent.push({ circuit, cls, bytes: it!.bytes });
        }
      }
      for (const [c, items] of this.q) if (!items.length) this.q.delete(c);
    }
    return sent;
  }
  pending() { return [...this.q.values()].reduce((a, l) => a + l.length, 0); }
}

// ---------- honesty probes and abuse handling ----------
export type ProbeResult = { ok: boolean; ms: number; tampered?: boolean; dropped?: boolean };
/** Canary traffic through a relay: known frames, checked on the far end. Updates a 0..1 reputation (exponential average) that selection uses. */
export class Reputation {
  private score = new Map<string, number>();
  get(id: string) { return this.score.get(id) ?? 0.5; } // newcomers start neutral: warm-up
  probe(id: string, p: ProbeResult) { const v = p.tampered || p.dropped ? 0 : p.ok ? (p.ms < 500 ? 1 : 0.6) : 0.2; this.score.set(id, this.get(id) * 0.8 + v * 0.2); return this.get(id); }
}

export type Action = "throttle" | "suspend" | "revoke" | "none";
/** Reports go through the audit log; repeated failures escalate with a cool-down; suspensions can be appealed (cleared) by a root. */
export class Abuse {
  readonly suspended = new Set<string>(); readonly throttled = new Set<string>();
  private strikes = new Map<string, { n: number; last: number }>(); private until = new Map<string, number>();
  constructor(readonly log: AuditLog, private now = () => Date.now(), private o = { throttleAt: 2, suspendAt: 4, cooldownMs: 3_600_000, revokeAt: 8 }) {}
  report(by: string, node: string, kind: string): Action {
    const s = this.strikes.get(node) ?? { n: 0, last: 0 };
    if (this.now() - s.last > this.o.cooldownMs * 24) s.n = 0; // old strikes expire
    s.n++; s.last = this.now(); this.strikes.set(node, s);
    this.log.append("abuse-report", { kind, strikes: s.n }, by); this.log.append("abuse-reported", { by, kind }, node);
    const act: Action = s.n >= this.o.revokeAt ? "revoke" : s.n >= this.o.suspendAt ? "suspend" : s.n >= this.o.throttleAt ? "throttle" : "none";
    if (act === "throttle") { this.throttled.add(node); this.until.set(node, this.now() + this.o.cooldownMs); }
    if (act === "suspend") { this.suspended.add(node); this.until.set(node, this.now() + this.o.cooldownMs * 24); }
    if (act !== "none") this.log.append(act, { strikes: s.n }, node);
    return act;
  }
  /** Automatic cool-down for throttles and temporary suspensions. */
  tick() { for (const [n, t] of this.until) if (this.now() >= t) { this.throttled.delete(n); this.suspended.delete(n); this.until.delete(n); this.log.append("cooldown", {}, n); } }
  /** Appeal path: a root clears a false positive. */
  appeal(node: string, by: string) { this.suspended.delete(node); this.throttled.delete(node); this.strikes.delete(node); this.until.delete(node); this.log.append("appeal-granted", { by }, node); }
}

/** What relaying roughly costs a volunteer, so they can choose sensible caps (uses the root cost model's price per TB on the small profile). */
export const monthlyCostUsd = (gb: number, profile = PROFILES[0]!) => Math.max(0, gb / 1000 - 0) * profile.usdPerTb;
