import { sha256, sign, verify, type Identity } from "../governance/index.ts";
import type { AuditLog } from "../identity/index.ts";

const DAY = 86_400_000;
export type Severity = "minor" | "major" | "severe";
export type Effect = "score-drop" | "throttle" | "capability-removed" | "suspension" | "revocation" | "relay-ban" | "data-rejected" | "quorum-removal";
/** Every sanction is a signed record: who, which rule and version, evidence hashes, whether interim, and the deadline to appeal. */
export interface Sanction { id: string; node: string; effect: Effect; rule: string; ruleVersion: string; evidence: string[]; severity: Severity; interim: boolean; at: number; appealBy: number; decidedBy: string[] /* algorithm version or role ids */; /** what the node is told, PT and EN */ explain: { en: string; pt: string }; sig: string; sponsor?: string }
const sMsg = (s: Omit<Sanction, "sig">) => `jabuti-sanction|${s.id}|${s.node}|${s.effect}|${s.rule}|${s.ruleVersion}|${s.evidence.join(",")}|${s.severity}|${s.interim}|${s.at}|${s.appealBy}`;
export const APPEAL_DAYS = 14;
export const sanction = async (root: Identity, o: Omit<Sanction, "id" | "at" | "appealBy" | "sig" | "explain" | "interim"> & { at?: number; interim?: boolean; explain?: Sanction["explain"] }): Promise<Sanction> => {
  const at = o.at ?? Date.now(), s = { ...o, interim: o.interim ?? (o.severity === "severe"), at, id: sha256(`${o.node}|${o.rule}|${at}|${o.evidence.join()}`).slice(0, 12), appealBy: at + APPEAL_DAYS * DAY, explain: o.explain ?? { en: `Rule ${o.rule} (${o.ruleVersion}) applied to your node: ${o.effect}. You may appeal within ${APPEAL_DAYS} days and see the evidence listed.`, pt: `A regra ${o.rule} (${o.ruleVersion}) foi aplicada ao seu nó: ${o.effect}. Você pode contestar em até ${APPEAL_DAYS} dias e ver as evidências listadas.` } };
  return { ...s, sig: await sign(root, sMsg(s)) };
};
export const verifySanction = (s: Sanction, rootKey: string) => verify(rootKey, sMsg(s), s.sig).catch(() => false);

export const CATEGORIES = ["network-fault", "scoring-error", "false-accusation", "compromised-key", "misunderstood-rules", "mitigating-circumstances", "other"] as const;
export type Category = (typeof CATEGORIES)[number];
export interface Appeal { id: string; sanction: string; node: string; by: string; category: Category; text: string; counter: string[] /* hashes of logs, diagnostics, connectivity test results */; at: number; sig: string }
const aMsg = (a: Omit<Appeal, "sig">) => `jabuti-appeal|${a.id}|${a.sanction}|${a.node}|${a.by}|${a.category}|${sha256(a.text)}|${a.counter.join(",")}|${a.at}`;
export const fileAppeal = async (me: Identity, s: Sanction, o: { by?: string; category: Category; text: string; counter?: string[]; at?: number }): Promise<Appeal> => { const at = o.at ?? Date.now(), a = { id: sha256(`${s.id}|${at}`).slice(0, 12), sanction: s.id, node: s.node, by: o.by ?? s.node, category: o.category, text: o.text, counter: o.counter ?? [], at }; return { ...a, sig: await sign(me, aMsg(a)) }; };

export type Outcome = "upheld" | "reduced" | "overturned";
export interface Review { appeal: string; panel: string[]; triage: { reproduced: boolean; note: string }; votes: Record<string, Outcome>; outcome?: Outcome; at?: number; restored?: { score: boolean; capabilities: string[]; creditBytes: number }; reasons?: string }
export interface Hooks {
  /** deterministic re-run of the original decision with the node's counter-evidence considered: true if the rule still fires */ recompute: (s: Sanction, a: Appeal) => boolean;
  keyOf: (node: string) => string | undefined; /** nodes related to a case (conflicts of interest): the deciders, sponsor chain, collaborators */ related: (s: Sanction) => string[];
  restore: (s: Sanction, outcome: Outcome) => Review["restored"];
}
export interface AppealPolicy { panel: number; frivolousLimit: number; cooldownDays: number; slaDays: Record<Severity, number> }
export const defaultAppeals: AppealPolicy = { panel: 3, frivolousLimit: 3, cooldownDays: 30, slaDays: { minor: 7, major: 14, severe: 21 } };

export class Appeals {
  readonly sanctions = new Map<string, Sanction>(); readonly appeals = new Map<string, Appeal>(); readonly reviews = new Map<string, Review>();
  private lost = new Map<string, number[]>(); private effective = new Map<string, boolean>();
  constructor(readonly log: AuditLog, private rootKey: string, private h: Hooks, private p = defaultAppeals, private now = () => Date.now()) {}
  /** Interim measures for severe cases stay in force during review; minor ones are suspended while the appeal is open. */
  async record(s: Sanction) { if (!(await verifySanction(s, this.rootKey))) throw new Error("bad sanction signature"); this.sanctions.set(s.id, s); this.effective.set(s.id, true); this.log.append("sanction", { id: s.id, effect: s.effect, rule: s.rule, ruleVersion: s.ruleVersion, evidence: s.evidence, interim: s.interim }, s.node); return s; }
  inForce(id: string) { return this.effective.get(id) === true; }
  async file(a: Appeal) {
    const s = this.sanctions.get(a.sanction); if (!s) throw new Error("unknown sanction");
    if (a.node !== s.node) throw new Error("appeal is for another node");
    const key = this.h.keyOf(a.by); if (!key || !(await verify(key, aMsg(a), a.sig).catch(() => false))) throw new Error("bad appeal signature");
    if (a.by !== s.node && a.by !== s.sponsor) throw new Error("only the node or its sponsor may appeal");
    if (!CATEGORIES.includes(a.category)) throw new Error("unknown category");
    if (a.at > s.appealBy) throw new Error("appeal deadline passed");
    if ([...this.reviews.values()].some((r) => this.appeals.get(r.appeal)?.sanction === s.id && !r.outcome)) throw new Error("an appeal for this sanction is already open");
    const recent = (this.lost.get(s.node) ?? []).filter((t) => this.now() - t < this.p.cooldownDays * DAY * 3); // anti-abuse: serial lost appeals earn a cooldown
    if (recent.length >= this.p.frivolousLimit && this.now() - recent[recent.length - 1]! < this.p.cooldownDays * DAY) throw new Error("appeal cooldown after repeated rejected appeals");
    this.appeals.set(a.id, a); this.log.append("appeal-filed", { id: a.id, sanction: s.id, category: a.category, counter: a.counter }, a.by);
    const reproduced = this.h.recompute(s, a); // 1. automatic triage: recompute deterministically
    const rev: Review = { appeal: a.id, panel: [], votes: {}, triage: { reproduced, note: reproduced ? "the rule still fires with the counter-evidence" : "the rule no longer fires with the counter-evidence: fast track to overturn" } };
    if (s.severity === "minor" && !s.interim) this.effective.set(s.id, false); // suspended while open
    this.reviews.set(a.id, rev); this.log.append("appeal-triage", { id: a.id, reproduced }, "system");
    return rev;
  }
  /** Independent review: nobody who decided, sponsored, or is related to the case; deterministic draw from eligible reviewers. */
  assign(appealId: string, eligible: string[]) {
    const a = this.appeals.get(appealId)!, s = this.sanctions.get(a.sanction)!, rev = this.reviews.get(appealId)!;
    const banned = new Set([...s.decidedBy, ...this.h.related(s), s.node, a.by]), pool = eligible.filter((r) => !banned.has(r)).sort((x, y) => sha256(appealId + x).localeCompare(sha256(appealId + y)));
    if (pool.length < this.p.panel) throw new Error("not enough independent reviewers");
    rev.panel = pool.slice(0, this.p.panel); this.log.append("appeal-panel", { id: appealId, panel: rev.panel }, "system"); return rev;
  }
  vote(appealId: string, reviewer: string, o: Outcome) {
    const rev = this.reviews.get(appealId)!; if (!rev.panel.includes(reviewer)) throw new Error("not on the panel"); if (rev.outcome) throw new Error("already decided");
    rev.votes[reviewer] = o; this.log.append("appeal-vote", { id: appealId, outcome: o }, reviewer);
    const tally: Record<string, number> = {}; for (const v of Object.values(rev.votes)) tally[v] = (tally[v] ?? 0) + 1;
    const win = (Object.keys(tally) as Outcome[]).find((k) => tally[k]! > this.p.panel / 2);
    return win ? this.decide(appealId, win) : rev;
  }
  /** Outcome restores status, score and capabilities and compensates measurable credit; the reasons are recorded and the signed log keeps the whole path. */
  decide(appealId: string, o: Outcome, reasons = "") {
    const rev = this.reviews.get(appealId)!, a = this.appeals.get(appealId)!, s = this.sanctions.get(a.sanction)!;
    rev.outcome = o; rev.at = this.now(); rev.reasons = reasons;
    if (o === "upheld") { this.effective.set(s.id, true); const l = this.lost.get(s.node) ?? []; l.push(this.now()); this.lost.set(s.node, l); } // an upheld, repeated-appeal pattern earns the cooldown
    else { rev.restored = this.h.restore(s, o); this.effective.set(s.id, o === "reduced"); }
    this.log.append("appeal-decided", { id: appealId, outcome: o, restored: rev.restored, reasons }, "panel");
    return rev;
  }
  /** SLA by severity: overdue reviews are visible to the transparency report and escalate to a root. */
  overdue() { return [...this.reviews.values()].filter((r) => { if (r.outcome) return false; const a = this.appeals.get(r.appeal)!, s = this.sanctions.get(a.sanction)!; return this.now() > a.at + this.p.slaDays[s.severity] * DAY; }); }
  /** Transparency without exposure: outcomes by effect and category, no node ids. */
  stats() { const m: Record<string, number> = {}; for (const r of this.reviews.values()) { const a = this.appeals.get(r.appeal)!, s = this.sanctions.get(a.sanction)!; const k = `${s.effect}:${r.outcome ?? "open"}`; m[k] = (m[k] ?? 0) + 1; } return m; }
}
