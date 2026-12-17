import { sha256, sign, verify, type Identity } from "../../governance/index.ts";
import type { AuditLog } from "../audit.ts";
import type { Flag } from "./index.ts";

const MIN = 60_000, HOUR = 3_600_000;
export type Sev = "S1" | "S2" | "S3" | "S4";
/** Timers by severity (acknowledge, contain, decide), in ms. S4 is network-wide. Draft numbers: tune with the drills (#63). */
export const SLA: Record<Sev, { ack: number; contain: number; decide: number }> = { S1: { ack: 24 * HOUR, contain: 72 * HOUR, decide: 7 * 24 * HOUR }, S2: { ack: 8 * HOUR, contain: 24 * HOUR, decide: 3 * 24 * HOUR }, S3: { ack: HOUR, contain: 4 * HOUR, decide: 24 * HOUR }, S4: { ack: 15 * MIN, contain: HOUR, decide: 4 * HOUR } };
export type CaseState = "new" | "acknowledged" | "contained" | "decided" | "closed";
export interface Case { id: string; sev: Sev; subject: string; rules: string[]; evidence: string[]; opened: number; owner?: string; state: CaseState; conflicts: string[]; log: { at: number; state: CaseState; by: string }[]; decision?: { action: string; guidelineRow: string; by: string[]; sig?: string }; safeMode?: { until: number; by: string[] } }
/** Which severity a flag set maps to: rule severity, cluster size and breadth. */
export const severityOf = (flags: Flag[]): Sev => (flags.some((f) => f.severity === 3 && f.confidence > 0.8) ? "S3" : flags.some((f) => f.severity >= 2) ? "S2" : "S1");
/** Sanction guideline table: which action a decision may take for which rule, and who must approve. */
export const GUIDELINE: Record<string, { max: "friction" | "capacity" | "verify" | "contain" | "escalate"; approvals: number }> = { burst: { max: "capacity", approvals: 1 }, leaked: { max: "friction", approvals: 1 }, sybilCluster: { max: "contain", approvals: 2 }, ring: { max: "verify", approvals: 2 }, insideTreeCredit: { max: "capacity", approvals: 1 }, probationEvasion: { max: "capacity", approvals: 1 }, impersonation: { max: "capacity", approvals: 2 } };
const OUTRANK = ["friction", "capacity", "verify", "contain", "escalate"];
export type Role = "responder" | "reviewer" | "root";
export interface Person { id: string; role: Role; related?: string[] /* sponsors/invitees/collaborators: conflicts */ }

export class Cases {
  readonly items = new Map<string, Case>(); private access: { who: string; case: string; at: number; until: number }[] = [];
  constructor(readonly log: AuditLog, private now = () => Date.now()) {}
  /** Case from a #61 flag set (one open case per subject). */
  open(flags: Flag[]) {
    const subject = flags[0]!.subject, ex = [...this.items.values()].find((c) => c.subject === subject && c.state !== "closed"); if (ex) { ex.evidence = [...new Set([...ex.evidence, ...flags.flatMap((f) => f.evidence)])]; return ex; }
    const c: Case = { id: sha256(`${subject}|${this.now()}`).slice(0, 10), sev: severityOf(flags), subject, rules: [...new Set(flags.map((f) => f.rule))].sort(), evidence: flags.flatMap((f) => f.evidence), opened: this.now(), state: "new", conflicts: [], log: [{ at: this.now(), state: "new", by: "system" }] };
    this.items.set(c.id, c); this.log.append("case-opened", { id: c.id, sev: c.sev, rules: c.rules, evidence: c.evidence }, subject); return c;
  }
  private conflicted(p: Person, c: Case) { return p.id === c.subject || !!p.related?.includes(c.subject) || c.conflicts.includes(p.id); }
  private step(c: Case, to: CaseState, by: Person) { c.state = to; c.log.push({ at: this.now(), state: to, by: by.id }); this.log.append(`case-${to}`, { id: c.id }, by.id); }
  take(id: string, p: Person) { const c = this.get(id); if (this.conflicted(p, c)) throw new Error("conflict of interest: cannot own this case"); if (p.role === "reviewer") throw new Error("reviewers do not own cases"); c.owner = p.id; this.step(c, "acknowledged", p); return c; }
  contain(id: string, p: Person) { const c = this.get(id); if (c.owner !== p.id) throw new Error("only the owner contains"); this.step(c, "contained", p); return c; }
  /** Four-eyes: the decision needs approvals per the guideline from people other than the owner, none conflicted; the action may not exceed the guideline's maximum. */
  async decide(id: string, owner: Person, action: string, approvers: { person: Person; key: Identity }[], rule = this.get(id).rules[0]!) {
    const c = this.get(id), g = GUIDELINE[rule]; if (!g) throw new Error(`no guideline row for ${rule}`);
    if (c.owner !== owner.id) throw new Error("only the owner proposes a decision");
    if (OUTRANK.indexOf(action) > OUTRANK.indexOf(g.max)) throw new Error(`guideline allows at most "${g.max}" for ${rule}: escalate to quorum`);
    const ok = approvers.filter((a) => a.person.id !== owner.id && !this.conflicted(a.person, c) && (a.person.role === "reviewer" || a.person.role === "root"));
    if (new Set(ok.map((a) => a.person.id)).size < g.approvals) throw new Error(`needs ${g.approvals} independent approvals`);
    const msg = `jabuti-case|${c.id}|${action}|${rule}|${c.evidence.join(",")}`, sigs = await Promise.all(ok.map((a) => sign(a.key, msg)));
    c.decision = { action, guidelineRow: rule, by: ok.map((a) => a.person.id), sig: sigs[0] }; this.step(c, "decided", owner); this.log.append("case-decision", { id: c.id, action, rule, approvers: c.decision.by, evidence: c.evidence }, owner.id);
    return c;
  }
  static verifyDecision = (c: Case, key: string) => verify(key, `jabuti-case|${c.id}|${c.decision!.action}|${c.decision!.guidelineRow}|${c.evidence.join(",")}`, c.decision!.sig!).catch(() => false);
  /** Emergency safe mode (S4): needs quorum (>= 2 roots) or the emergency role, always auto-expires. */
  safeMode(id: string, approvers: Person[], hours = 4) { const c = this.get(id); if (c.sev !== "S4") throw new Error("safe mode is for S4 only"); const roots = new Set(approvers.filter((p) => p.role === "root").map((p) => p.id)); if (roots.size < 2) throw new Error("safe mode needs two roots"); c.safeMode = { until: this.now() + Math.min(hours, 12) * HOUR, by: [...roots] }; this.log.append("safe-mode", { id, until: c.safeMode.until }, "quorum"); return c; }
  inSafeMode() { return [...this.items.values()].some((c) => c.safeMode && c.safeMode.until > this.now()); }
  /** Reading raw network/device signals is time-limited and logged. */
  grantSignals(p: Person, caseId: string, minutes = 60) { const c = this.get(caseId); if (this.conflicted(p, c)) throw new Error("conflict of interest"); const g = { who: p.id, case: caseId, at: this.now(), until: this.now() + minutes * MIN }; this.access.push(g); this.log.append("signal-access", { case: caseId, minutes }, p.id); return g; }
  canSeeSignals(who: string, caseId: string) { return this.access.some((g) => g.who === who && g.case === caseId && g.until > this.now()); }
  /** SLA state per case: breaches are surfaced (and in the metrics dashboard). */
  breaches() { const out: { id: string; phase: "ack" | "contain" | "decide"; late: number }[] = []; for (const c of this.items.values()) { if (c.state === "closed") continue; const sla = SLA[c.sev], age = this.now() - c.opened, order: CaseState[] = ["new", "acknowledged", "contained", "decided", "closed"], at = order.indexOf(c.state); if (at < 1 && age > sla.ack) out.push({ id: c.id, phase: "ack", late: age - sla.ack }); if (at < 2 && age > sla.contain) out.push({ id: c.id, phase: "contain", late: age - sla.contain }); if (at < 3 && age > sla.decide) out.push({ id: c.id, phase: "decide", late: age - sla.decide }); } return out; }
  close(id: string, p: Person, review: string) { const c = this.get(id); if (!c.decision) throw new Error("decide first"); if (!review) throw new Error("a post-incident review note is required"); this.step(c, "closed", p); return c; }
  private get(id: string) { const c = this.items.get(id); if (!c) throw new Error("unknown case"); return c; }
}
const T: Record<string, Record<"en" | "pt", string>> = {
  notice: { en: "We noticed {what} on your invites. Your invite capacity is {change} until {until}. To resolve it: declare a batch, give context, or release invitees you do not recognise. You can appeal.", pt: "Notamos {what} em seus convites. Sua capacidade de convite está {change} até {until}. Para resolver: declare um lote, dê contexto ou libere convidados que você não reconhece. Você pode contestar." },
  apology: { en: "We flagged your batch by mistake ({what}). We lifted the restriction and restored {change}. Sorry for the trouble.", pt: "Sinalizamos seu lote por engano ({what}). Removemos a restrição e restauramos {change}. Desculpe o transtorno." },
  closure: { en: "Case {id} is closed: {what}.", pt: "Caso {id} encerrado: {what}." },
};
export const render = (k: keyof typeof T, lang: "en" | "pt", v: Record<string, string>) => T[k]![lang].replace(/\{(\w+)\}/g, (_, x) => v[x] ?? `{${x}}`);
export const TEMPLATES = T;
