import { sha256, sign, type Identity } from "../../governance/index.ts";
import type { AuditLog } from "../audit.ts";
import { sponsorCycles } from "../sponsorship/index.ts";

export const RULESET = "abuse/1";
const DAY = 86_400_000, HOUR = 3_600_000;

/** Events the rules consume. Network and device signals are already hashed/coarse when they arrive (`net` = hashed ASN/region bucket, `fp` = salted short-lived device fingerprint): the rules never see raw addresses. */
export type Ev =
  | { t: "invite.create"; at: number; sponsor: string; invite: string; batch?: string; vouch?: string }
  | { t: "invite.accept"; at: number; invite: string; sponsor: string; invitee: string; net: string; fp: string; sponsorNet?: string; sponsorFp?: string }
  | { t: "invite.fail"; at: number; invite: string; fp: string }
  | { t: "task"; at: number; node: string; answer: string; correct: boolean; ms: number }
  | { t: "credit"; at: number; node: string; from: string; kind: "verify" | "relay" | "accept" }
  | { t: "active"; at: number; node: string }
  | { t: "misbehave"; at: number; node: string; sponsor?: string }
  | { t: "report"; at: number; by: string; against: string }
  | { t: "queue"; at: number; fp: string; rejected?: boolean }
  | { t: "batch.declare"; at: number; sponsor: string; batch: string; size: number; approved: boolean; net?: string; from: number; to: number };

export interface Flag { rule: string; subject: string; kind: "sponsor" | "invitee" | "cluster"; severity: 1 | 2 | 3; confidence: number; evidence: string[]; shadow: boolean; at: number; note: string }
export interface RuleCfg { enabled: boolean; shadow: boolean; /** adjustable numbers; the ruleset documents each */ p: Record<string, number> }
export type Rules = Record<string, RuleCfg>;
export const defaultRules: Rules = {
  burst: { enabled: true, shadow: false, p: { windowH: 1, perWindow: 8, capacityMul: 3 } },
  lowConversion: { enabled: true, shadow: false, p: { minCreated: 20, maxRate: 0.05 } },
  leaked: { enabled: true, shadow: false, p: { distinctNets: 3, failedCodes: 10 } },
  sybilCluster: { enabled: true, shadow: false, p: { minSize: 5, sameFpShare: 0.6, maxActivity: 3, maxDistinctDevices: 0.1 } },
  ring: { enabled: true, shadow: false, p: { minSize: 3 } },
  insideTreeCredit: { enabled: true, shadow: false, p: { share: 0.8, minCredits: 10 } },
  throwaway: { enabled: true, shadow: true, p: { dormantDays: 14, minInvitees: 5 } }, // shadow first: needs baselines
  probationEvasion: { enabled: true, shadow: false, p: { identicalAnswers: 3, tooFastMs: 500 } },
  impersonation: { enabled: true, shadow: false, p: { vouchReuse: 5 } },
  queueFlood: { enabled: true, shadow: false, p: { perFpPerDay: 5, windowH: 24 } },
  griefing: { enabled: true, shadow: false, p: { withinH: 48, minInvitees: 3 } },
  targeted: { enabled: true, shadow: false, p: { reports: 5, distinctReporters: 2 } },
};

const h = (x: unknown) => sha256(JSON.stringify(x)).slice(0, 12);
const mk = (rule: string, cfg: RuleCfg, f: Omit<Flag, "rule" | "shadow">): Flag => ({ rule, shadow: cfg.shadow, ...f });

/** Deterministic function of (events, rules, now): same inputs, same flags, so an appeal can reproduce the decision. */
export const analyze = (evs: Ev[], rules: Rules = defaultRules, now = Date.now(), ctx: { capacity?: Record<string, number>; sharedNets?: Set<string> } = {}): Flag[] => {
  const out: Flag[] = [], on = (r: string) => rules[r]?.enabled ? rules[r]! : undefined;
  const batches = evs.filter((e): e is Extract<Ev, { t: "batch.declare" }> => e.t === "batch.declare" && e.approved);
  const declared = (sponsor: string, at: number, net?: string) => batches.some((b) => b.sponsor === sponsor && at >= b.from && at <= b.to && (!b.net || !net || b.net === net));
  const created = evs.filter((e): e is Extract<Ev, { t: "invite.create" }> => e.t === "invite.create"), accepts = evs.filter((e): e is Extract<Ev, { t: "invite.accept" }> => e.t === "invite.accept");
  const by = <T,>(l: T[], k: (x: T) => string) => { const m = new Map<string, T[]>(); for (const x of l) (m.get(k(x)) ?? m.set(k(x), []).get(k(x))!).push(x); return m; };
  const bySponsor = by(created, (e) => e.sponsor), accBySponsor = by(accepts, (e) => e.sponsor);

  let c = on("burst");
  if (c) for (const [s, l] of bySponsor) { const w = c.p.windowH! * HOUR, ts = l.map((e) => e.at).sort((a, b) => a - b); let best = 0, at = 0; for (let i = 0, j = 0; i < ts.length; i++) { while (ts[i]! - ts[j]! > w) j++; if (i - j + 1 > best) { best = i - j + 1; at = ts[i]!; } }
    const limit = Math.max(c.p.perWindow!, (ctx.capacity?.[s] ?? 0) * c.p.capacityMul!);
    if (best > limit && !declared(s, at)) out.push(mk("burst", c, { subject: s, kind: "sponsor", severity: 2, confidence: Math.min(1, best / (limit * 2)), evidence: [h([s, best, at])], at, note: `${best} invites in ${c.p.windowH}h (limit ${limit}) with no declared batch` })); }
  c = on("lowConversion");
  if (c) for (const [s, l] of bySponsor) { const acc = accBySponsor.get(s)?.length ?? 0; if (l.length >= c.p.minCreated! && acc / l.length < c.p.maxRate! && !l.some((e) => e.batch)) out.push(mk("lowConversion", c, { subject: s, kind: "sponsor", severity: 1, confidence: 0.6, evidence: [h([s, l.length, acc])], at: now, note: `${acc} of ${l.length} invites accepted (link spraying?)` })); }
  c = on("leaked");
  if (c) { for (const [inv, l] of by(accepts, (e) => e.invite)) { const nets = new Set(l.map((e) => e.net)), sNet = l[0]!.sponsorNet; if (nets.size >= c.p.distinctNets! || (sNet && l.length === 1 && l[0]!.net !== sNet && !ctx.sharedNets?.has(l[0]!.net) && false)) out.push(mk("leaked", c, { subject: inv, kind: "cluster", severity: 2, confidence: 0.7, evidence: [h([inv, [...nets].sort()])], at: now, note: `one invite accepted from ${nets.size} networks` })); }
    for (const [inv, l] of by(evs.filter((e): e is Extract<Ev, { t: "invite.fail" }> => e.t === "invite.fail"), (e) => e.invite)) if (l.length >= c.p.failedCodes!) out.push(mk("leaked", c, { subject: inv, kind: "cluster", severity: 1, confidence: 0.5, evidence: [h([inv, l.length])], at: now, note: `${l.length} failed attempts on one code` })); }
  const act = new Map<string, number>(); for (const e of evs) if (e.t === "active" || e.t === "credit" || e.t === "task") act.set((e as { node: string }).node, (act.get((e as { node: string }).node) ?? 0) + 1);
  c = on("sybilCluster");
  if (c) for (const [s, l] of accBySponsor) { if (l.length < c.p.minSize!) continue; const fps = by(l, (e) => e.fp), top = Math.max(...[...fps.values()].map((x) => x.length)), few = fps.size / l.length <= c.p.maxDistinctDevices!, share = few ? 1 : top / l.length, nets = new Set(l.map((e) => e.net));
    const maxAct = c.p.maxActivity!, lowAct = l.filter((e) => (act.get(e.invitee) ?? 0) <= maxAct).length / l.length;
    const shared = [...nets].every((n) => ctx.sharedNets?.has(n)); // a university or household behind one NAT: not by itself a Sybil signal
    if (share >= c.p.sameFpShare! && lowAct >= 0.8 && !declared(s, l[0]!.at, l[0]!.net) && !(shared && share < 0.9)) out.push(mk("sybilCluster", c, { subject: s, kind: "cluster", severity: 3, confidence: Math.min(1, 0.5 + 0.5 * share * lowAct), evidence: [h([s, l.map((e) => e.invitee).sort()])], at: now, note: `${l.length} invitees, ${(share * 100) | 0}% share a device signal, ${(lowAct * 100) | 0}% nearly inactive` })); }
  c = on("ring");
  if (c) { const edges = accepts.map((e) => ({ sponsor: e.sponsor, invitee: e.invitee })); for (const cyc of sponsorCycles(edges)) if (cyc.length >= 2) out.push(mk("ring", c, { subject: cyc.slice().sort().join(">"), kind: "cluster", severity: 2, confidence: 0.8, evidence: [h(cyc.slice().sort())], at: now, note: `cyclic sponsoring among ${cyc.length} nodes` })); }
  c = on("insideTreeCredit");
  if (c) { const treeOf = new Map<string, string>(); for (const e of accepts) treeOf.set(e.invitee, e.sponsor); const credits = evs.filter((e): e is Extract<Ev, { t: "credit" }> => e.t === "credit");
    for (const [n, l] of by(credits, (e) => e.node)) { if (l.length < c.p.minCredits!) continue; const myTree = treeOf.get(n) ?? n, inside = l.filter((e) => (treeOf.get(e.from) ?? e.from) === myTree).length / l.length; if (inside >= c.p.share!) out.push(mk("insideTreeCredit", c, { subject: n, kind: "invitee", severity: 2, confidence: inside, evidence: [h([n, l.length, inside])], at: now, note: `${(inside * 100) | 0}% of credit comes from its own sponsor tree` })); } }
  c = on("throwaway");
  if (c) for (const [s, l] of accBySponsor) { if (l.length < c.p.minInvitees!) continue; const dd = c.p.dormantDays! * DAY, dormant = l.filter((e) => { const last = Math.max(e.at, ...evs.filter((x) => (x as { node?: string }).node === e.invitee).map((x) => x.at)); return now - last > dd && (act.get(e.invitee) ?? 0) <= 2; }); if (dormant.length / l.length >= 0.6) out.push(mk("throwaway", c, { subject: s, kind: "sponsor", severity: 1, confidence: 0.5, evidence: [h([s, dormant.length])], at: now, note: `${dormant.length} of ${l.length} invitees did the minimum and went dormant` })); }
  c = on("probationEvasion");
  if (c) { const tasks = evs.filter((e): e is Extract<Ev, { t: "task" }> => e.t === "task"); for (const [n, l] of by(tasks, (e) => e.node)) if (l.filter((e) => e.correct && e.ms < c!.p.tooFastMs!).length >= 2) out.push(mk("probationEvasion", c, { subject: n, kind: "invitee", severity: 2, confidence: 0.7, evidence: [h([n, "fast"])], at: now, note: "known-answer tasks solved faster than a person or a run could" }));
    for (const [a, l] of by(tasks.filter((e) => e.correct), (e) => e.answer)) { const nodes = new Set(l.map((e) => e.node)); if (nodes.size >= c.p.identicalAnswers!) out.push(mk("probationEvasion", c, { subject: [...nodes].sort().join(","), kind: "cluster", severity: 2, confidence: 0.7, evidence: [h([a, [...nodes].sort()])], at: now, note: `${nodes.size} nodes returned the byte-identical answer to a task (copied or precomputed)` })); } }
  c = on("impersonation");
  if (c) for (const [v, l] of by(created.filter((e) => e.vouch), (e) => e.vouch!)) { const sponsors = new Set(l.map((e) => e.sponsor)); if (l.length >= c.p.vouchReuse!) out.push(mk("impersonation", c, { subject: [...sponsors].sort().join(","), kind: "sponsor", severity: 2, confidence: sponsors.size > 1 ? 0.9 : 0.5, evidence: [h([v])], at: now, note: `one vouching note reused on ${l.length} invites by ${sponsors.size} sponsor(s)` })); }
  c = on("queueFlood");
  if (c) for (const [fp, l] of by(evs.filter((e): e is Extract<Ev, { t: "queue" }> => e.t === "queue"), (e) => e.fp)) { const recent = l.filter((e) => now - e.at <= c!.p.windowH! * HOUR); if (recent.length > c.p.perFpPerDay!) out.push(mk("queueFlood", c, { subject: fp, kind: "cluster", severity: 1, confidence: 0.8, evidence: [h([fp, recent.length])], at: now, note: `${recent.length} open-queue requests from one device signal in ${c.p.windowH}h` })); }
  c = on("griefing");
  if (c) { const joined = new Map(accepts.map((e) => [e.invitee, e])); const wh = c.p.withinH! * HOUR, bad = evs.filter((e): e is Extract<Ev, { t: "misbehave" }> => e.t === "misbehave" && joined.has(e.node) && e.at - joined.get(e.node)!.at <= wh && (act.get(e.node) ?? 0) <= 3);
    for (const [s, l] of by(bad, (e) => joined.get(e.node)!.sponsor)) if (new Set(l.map((e) => e.node)).size >= Math.min(c.p.minInvitees!, 3) || l.length >= 2) out.push(mk("griefing", c, { subject: s, kind: "sponsor", severity: 1, confidence: 0.6, evidence: [h([s, l.map((e) => e.node).sort()])], at: now, note: "invitees with no history misbehaved right after joining: protect the sponsor (shared-risk penalties bounded and appealable)" })); }
  c = on("targeted");
  if (c) for (const [s, l] of by(evs.filter((e): e is Extract<Ev, { t: "report" }> => e.t === "report"), (e) => e.against)) { const who = new Set(l.map((e) => e.by)); if (l.length >= c.p.reports! && who.size <= c.p.distinctReporters!) out.push(mk("targeted", c, { subject: s, kind: "sponsor", severity: 1, confidence: 0.7, evidence: [h([s, [...who].sort()])], at: now, note: `${l.length} reports against one sponsor from only ${who.size} reporter(s): discount them` })); }
  return out.sort((a, b) => a.rule.localeCompare(b.rule) || a.subject.localeCompare(b.subject));
};

// ================= scoring and responses =================
export const WEIGHT: Record<string, number> = { burst: 0.4, lowConversion: 0.2, leaked: 0.4, sybilCluster: 0.8, ring: 0.6, insideTreeCredit: 0.5, throwaway: 0.2, probationEvasion: 0.5, impersonation: 0.6, queueFlood: 0.2, griefing: 0, targeted: 0 };
/** Combined risk per subject: noisy-or of weighted, confidence-scaled evidence. Griefing/targeted flags protect the target, they add no risk. */
export const risk = (flags: Flag[]) => { const m = new Map<string, { risk: number; rules: string[] }>(); for (const f of flags.filter((x) => !x.shadow && (WEIGHT[x.rule] ?? 0.3) > 0)) { const r = m.get(f.subject) ?? { risk: 0, rules: [] }; r.risk = 1 - (1 - r.risk) * (1 - (WEIGHT[f.rule] ?? 0.3) * f.confidence); r.rules.push(f.rule); m.set(f.subject, r); } return m; };

export type Level = "observe" | "friction" | "capacity" | "verify" | "contain" | "escalate" | "protect";
export interface Action { id: string; subject: string; level: Level; rules: string[]; evidence: string[]; at: number; expires: number; ruleset: string; sig?: string; note: string }
const LADDER: { min: number; level: Level; days: number }[] = [{ min: 0.15, level: "observe", days: 7 }, { min: 0.3, level: "friction", days: 7 }, { min: 0.5, level: "capacity", days: 14 }, { min: 0.65, level: "verify", days: 14 }, { min: 0.8, level: "contain", days: 14 }, { min: 0.92, level: "escalate", days: 30 }];
/** Graduated responses; every action expires (automatic de-escalation) and is signed with its rule ids and evidence hashes. Automation never bans permanently: "escalate" only opens a case for roles/quorum. */
export const respond = async (flags: Flag[], now: number, root?: Identity, log?: AuditLog): Promise<Action[]> => {
  const acts: Action[] = [], enforce = flags.filter((f) => !f.shadow);
  for (const [subject, r] of risk(enforce)) {
    const step = [...LADDER].reverse().find((l) => r.risk >= l.min); if (!step) continue;
    const ev = enforce.filter((f) => f.subject === subject).flatMap((f) => f.evidence), a: Action = { id: h([subject, ev, now]), subject, level: step.level, rules: [...new Set(r.rules)].sort(), evidence: ev, at: now, expires: now + step.days * DAY, ruleset: RULESET, note: `risk ${r.risk.toFixed(2)}` };
    if (root) a.sig = await sign(root, `jabuti-abuse|${a.id}|${a.subject}|${a.level}|${a.rules.join(",")}|${a.evidence.join(",")}|${a.expires}|${a.ruleset}`);
    log?.append("abuse-action", { id: a.id, level: a.level, rules: a.rules, evidence: a.evidence, expires: a.expires }, subject); acts.push(a);
  }
  for (const f of flags.filter((x) => x.shadow)) log?.append("abuse-shadow", { rule: f.rule, subject: f.subject, evidence: f.evidence }, f.subject); // logged, never enforced
  for (const f of enforce.filter((x) => x.rule === "griefing" || x.rule === "targeted")) acts.push({ id: h([f.subject, f.rule, now]), subject: f.subject, level: "protect", rules: [f.rule], evidence: f.evidence, at: now, expires: now + 30 * DAY, ruleset: RULESET, note: f.note });
  return acts;
};
/** An action in force at time t (expired ones fall away without anyone doing anything). */
export const inForce = (acts: Action[], now: number) => acts.filter((a) => a.expires > now);
export * from "./cases.ts";
