import { CATALOG, runDrill, type Scenario } from "./index.ts";
import { validate } from "./authoring.ts";

export const CHECKLIST_VERSION = "1.0.0";
export type Sev = "blocker" | "major" | "minor";
export interface Item { id: string; sev: Sev; method: "auto" | "manual"; title: { en: string; pt: string }; criteria: string }
/** Versioned review checklist. Changelog: 1.0.0 initial. */
export const CHECKLIST: Item[] = [
  { id: "A1", sev: "blocker", method: "auto", title: { en: "Schema version current", pt: "Versão de esquema atual" }, criteria: "scenario.version equals SCHEMA_VERSION" },
  { id: "A2", sev: "minor", method: "auto", title: { en: "Kebab-case id", pt: "Id em kebab-case" }, criteria: "/^[a-z][a-z0-9-]*$/" },
  { id: "B1", sev: "blocker", method: "auto", title: { en: "Unique id", pt: "Id único" }, criteria: "no other scenario has this id" },
  { id: "B2", sev: "blocker", method: "auto", title: { en: "Deterministic", pt: "Determinístico" }, criteria: "same seed, same events" },
  { id: "B3", sev: "blocker", method: "auto", title: { en: "Builds without errors", pt: "Constrói sem erros" }, criteria: "build() does not throw" },
  { id: "C1", sev: "blocker", method: "auto", title: { en: "Ground-truth labels", pt: "Rótulos de verdade" }, criteria: "attackers/victims/benign anomalies are labelled" },
  { id: "C2", sev: "blocker", method: "auto", title: { en: "No label leakage", pt: "Sem vazamento de rótulo" }, criteria: "identifiers do not reveal the answer" },
  { id: "C3", sev: "blocker", method: "auto", title: { en: "Benign twin", pt: "Gêmeo benigno" }, criteria: "attack has an existing benign twin" },
  { id: "D1", sev: "major", method: "auto", title: { en: "Thresholds justified", pt: "Limiares justificados" }, criteria: "loose thresholds explained in gaps" },
  { id: "D2", sev: "major", method: "auto", title: { en: "Targets stated", pt: "Metas declaradas" }, criteria: "containment deadline and rules named" },
  { id: "D3", sev: "major", method: "auto", title: { en: "Benign ceiling stated", pt: "Teto benigno declarado" }, criteria: "benign scenario names the highest acceptable level" },
  { id: "F1", sev: "blocker", method: "auto", title: { en: "No real personal data", pt: "Sem dados pessoais reais" }, criteria: "no emails, CPF, phones" },
  { id: "G1", sev: "major", method: "auto", title: { en: "PT and EN text", pt: "Texto em PT e EN" }, criteria: "both titles present" },
  { id: "H1", sev: "minor", method: "auto", title: { en: "Covers listed", pt: "Cobertura listada" }, criteria: "rules/runbooks in covers" },
  { id: "E1", sev: "major", method: "manual", title: { en: "Realistic attacker", pt: "Atacante realista" }, criteria: "behaviour matches the threat description; skill and patience plausible" },
  { id: "E2", sev: "major", method: "manual", title: { en: "Plausible benign twin", pt: "Gêmeo benigno plausível" }, criteria: "the twin is something that really happens" },
  { id: "I1", sev: "minor", method: "manual", title: { en: "Gaps are honest", pt: "Lacunas honestas" }, criteria: "gaps names what reality has that the simulation lacks" },
];
export type Tier = 1 | 2 | 3;
/** Tier 3 = scenarios whose outcome could justify sanction policy (combined/adaptive, or severe responses): needs two reviewers. */
export const tierOf = (sc: Scenario): Tier => (/adaptive|chaos|combined|key-compromise/.test(sc.id) ? 3 : sc.expect.containLevel === undefined && sc.kind === "attack" ? 2 : 1);

export interface Waiver { item: string; reason: string; by: string; at: number; expires: number }
export class Review {
  readonly manual = new Map<string, { ok: boolean; by: string }>(); readonly waivers: Waiver[] = []; readonly signoffs: string[] = [];
  constructor(readonly sc: Scenario, readonly author: string, private catalog: Scenario[] = CATALOG, private now = () => Date.now()) {}
  auto() { const failed = new Map<string, string>(); for (const i of validate(this.sc, this.catalog)) if (!failed.has(i.id)) failed.set(i.id, i.msg); return CHECKLIST.filter((c) => c.method === "auto").map((c) => ({ ...c, pass: !failed.has(c.id), msg: failed.get(c.id) })); }
  private waived(id: string) { return this.waivers.some((w) => w.item === id && w.expires > this.now()); }
  /** Manual items: conflict-free reviewers only; the author cannot review their own scenario. */
  mark(item: string, by: string, ok: boolean) { if (by === this.author) throw new Error("no self-approval: the author cannot review their own scenario"); if (!CHECKLIST.find((c) => c.id === item && c.method === "manual")) throw new Error("not a manual item"); this.manual.set(item, { ok, by }); }
  /** A waiver of a blocker needs a reason and expires; waived items are reported, never silently dropped. */
  waive(item: string, by: string, reason: string, days = 30) { if (by === this.author) throw new Error("the author cannot waive their own finding"); if (!reason.trim()) throw new Error("a waiver needs a reason"); const w = { item, reason, by, at: this.now(), expires: this.now() + days * 86_400_000 }; this.waivers.push(w); return w; }
  blockers() { const out = this.auto().filter((r) => !r.pass && r.sev === "blocker" && !this.waived(r.id)).map((r) => r.id); for (const c of CHECKLIST.filter((x) => x.method === "manual" && x.sev !== "minor")) { const m = this.manual.get(c.id); if (!m?.ok && !this.waived(c.id)) out.push(c.id); } return out; }
  signoff(by: string) { if (by === this.author) throw new Error("no self-approval"); if (this.signoffs.includes(by)) throw new Error("already signed off"); if (this.blockers().length) throw new Error(`blockers remain: ${this.blockers().join(", ")}`); this.signoffs.push(by); return this.approved(); }
  approved() { return this.signoffs.length >= (tierOf(this.sc) === 3 ? 2 : 1) && this.blockers().length === 0; } // four-eyes for tier 3
  waiversInUse() { return this.waivers.filter((w) => w.expires > this.now()); }
  report() { return { scenario: this.sc.id, checklist: CHECKLIST_VERSION, tier: tierOf(this.sc), auto: this.auto().map(({ id, sev, pass, msg }) => ({ id, sev, pass, msg })), manual: [...this.manual].map(([id, m]) => ({ id, ...m })), waivers: this.waiversInUse(), approved: this.approved() }; }
}
/** Quarantine: runs a scenario several times per seed; if the result is not identical (flaky) or any seed does not pass, it is quarantined (excluded from the blocking suite, listed). */
export const quarantine = async (scs: Scenario[], seeds = [1, 2], reps = 2) => { const out: { id: string; why: string }[] = []; for (const sc of scs) { const grades = new Set<string>(); for (const seed of seeds) { const rs = await Promise.all(Array.from({ length: reps }, () => runDrill(sc, seed))); const s = new Set(rs.map((r) => JSON.stringify({ ...r, evalMs: 0 }))); if (s.size > 1) out.push({ id: sc.id, why: `flaky: seed ${seed} gave different results across runs` }); rs.forEach((r) => grades.add(r.grade)); } if (grades.has("fail") && !out.some((o) => o.id === sc.id)) out.push({ id: sc.id, why: "failing for the reference configuration" }); } return out; };
