import { sha256, sign, verify, type Identity } from "../../governance/index.ts";
import { LEVEL } from "../roles.ts";
import type { AuditLog } from "../audit.ts";
import type { Profile } from "../../reputation/index.ts";

// ================= the signed record =================
export type Scope = "compute" | "data" | "relay";
export interface Sponsorship { id: string; sponsor: string; invitee: string; role: string; /** highest privilege level the invitee may reach while sponsored (never above the sponsor's own ceiling) */ ceiling: number; scope: Scope[]; at: number; expires: number; vouch?: string; /** sponsor signature */ sigSponsor: string; /** invitee acceptance (a sponsorship without it has no effect) */ sigInvitee?: string; ended?: { at: number; why: "left" | "released" | "orphaned" | "revoked-sponsor" } }
const body = (s: Omit<Sponsorship, "sigSponsor" | "sigInvitee" | "ended">) => `jabuti-sponsor|${s.id}|${s.sponsor}|${s.invitee}|${s.role}|${s.ceiling}|${[...s.scope].sort().join(",")}|${s.at}|${s.expires}`; // the vouch note is NOT signed as a commitment
export interface SponsorPolicy {
  /** who may be granted what: sponsor role -> granted roles, with the scopes only some sponsors may hand out */ table: Record<string, { grant: string[]; scopes: Scope[] }>;
  capacity: { perWindowDays: number; base: Record<string, number>; max: number; /** share of network admissions always left for the open request queue */ openReserve: number };
  probationCeiling: number; ttlDays: number;
  risk: { generation: number[]; perIncidentCap: number; perWindowCap: number; windowDays: number; coolingDays: number };
  /** invitee credit that comes from interactions inside the sponsor's own tree counts for nothing above this share */ insideTreeShare: number; creditCap: number;
}
export const defaultSponsorPolicy: SponsorPolicy = {
  table: { root: { grant: ["contributor", "receiver"], scopes: ["compute", "data", "relay"] }, contributor: { grant: ["receiver"], scopes: ["compute"] } },
  capacity: { perWindowDays: 7, base: { root: 20, contributor: 2, receiver: 0 }, max: 50, openReserve: 0.2 },
  probationCeiling: 20, ttlDays: 90,
  risk: { generation: [0.25, 0.1, 0], perIncidentCap: 0.1, perWindowCap: 0.2, windowDays: 30, coolingDays: 14 },
  insideTreeShare: 0.5, creditCap: 10,
};
const DAY = 86_400_000;

export const propose = async (me: Identity, o: { sponsor: string; invitee: string; role: string; ceiling: number; scope: Scope[]; vouch?: string; now?: number }, sponsorRole: string, sponsorCeiling: number, p = defaultSponsorPolicy): Promise<Sponsorship> => {
  const rule = p.table[sponsorRole];
  if (o.sponsor === o.invitee) throw new Error("self-sponsoring is not allowed");
  if (!rule || !rule.grant.includes(o.role)) throw new Error(`${sponsorRole} may not sponsor ${o.role}`);
  if (!((LEVEL[o.role] ?? Infinity) < (LEVEL[sponsorRole] ?? 0))) throw new Error("role must be strictly below the sponsor's");
  if (o.scope.some((s) => !rule.scopes.includes(s))) throw new Error(`scope not allowed for ${sponsorRole}: ${o.scope.filter((s) => !rule.scopes.includes(s)).join(",")}`);
  if (o.ceiling >= sponsorCeiling || o.ceiling > (LEVEL[o.role] ?? 0)) throw new Error("ceiling must be below the sponsor's ceiling and within the granted role"); // no escalation through a chain
  const now = o.now ?? Date.now(), s = { id: sha256(`${o.sponsor}|${o.invitee}|${now}`).slice(0, 16), sponsor: o.sponsor, invitee: o.invitee, role: o.role, ceiling: o.ceiling, scope: o.scope, at: now, expires: now + p.ttlDays * DAY };
  return { ...s, vouch: o.vouch, sigSponsor: await sign(me, body(s)) };
};
export const accept = async (me: Identity, s: Sponsorship) => ({ ...s, sigInvitee: await sign(me, body(s) + "|accepted") });
/** Active only with both signatures, inside its term and not ended. `keyOf` follows the identity chain (rotated keys keep the sponsorship because the node id stays). */
export const active = async (s: Sponsorship, keyOf: (node: string) => string | undefined, now = Date.now()) => {
  const a = keyOf(s.sponsor), b = keyOf(s.invitee);
  return !!a && !!b && !!s.sigInvitee && !s.ended && now < s.expires && (await verify(a, body(s), s.sigSponsor).catch(() => false)) && (await verify(b, body(s) + "|accepted", s.sigInvitee).catch(() => false));
};
/** What the invitee reads before accepting, and what the sponsor commits to. */
export const commitmentText = (s: Pick<Sponsorship, "role" | "ceiling" | "scope" | "expires" | "at">, p = defaultSponsorPolicy, lang: "en" | "pt" = "en") => {
  const days = Math.round((s.expires - s.at) / DAY), g = p.risk.generation.map((x) => `${x * 100}%`).join(" / ");
  return lang === "pt"
    ? `Você entra como ${s.role} (teto de privilégio ${s.ceiling}, escopo: ${s.scope.join(", ")}) por ${days} dias. Seu patrocinador responde de forma LIMITADA por má conduta verificada sua: no máximo ${g} da sua penalidade (por geração), com tetos por incidente e por janela. Você começa em período de teste (privilégio reduzido, mais verificação) até concluir trabalho verificado. Você pode sair a qualquer momento; o patrocinador não pode acelerar seu período de teste apenas com recomendação.`
    : `You join as ${s.role} (privilege ceiling ${s.ceiling}, scope: ${s.scope.join(", ")}) for ${days} days. Your sponsor shares a LIMITED part of the consequences of your verified misconduct: at most ${g} of your penalty (by generation), capped per incident and per window. You start on probation (reduced privilege, more verification) until you complete verified work. You can leave at any time; your sponsor cannot shorten your probation by vouching alone.`;
};

/** The invitee's effective ceiling now: probation caps it, vouching alone never does. */
export const effectiveCeiling = (s: Sponsorship, invitee: Pick<Profile, "probation">, p = defaultSponsorPolicy) => (invitee.probation ? Math.min(s.ceiling, p.probationCeiling) : s.ceiling);

// ================= invite capacity =================
export type Health = "probation" | "active" | "flagged" | "sanctioned" | "released";
/** Capacity per window: base by role, scaled by the sponsor's own standing and identity age, grown by healthy invitees and cut by sanctioned ones; minus what was already used. A share of the global admission rate is reserved for the open queue, so outsiders always have a path. */
export const capacity = (o: { role: string; conductLo: number; ageDays: number; invitees: Health[]; usedThisWindow: number }, p = defaultSponsorPolicy) => {
  const base = p.capacity.base[o.role] ?? 0, count = (h: Health) => o.invitees.filter((x) => x === h).length;
  const standing = Math.max(0, Math.min(1, o.conductLo / 0.7)), age = Math.min(1, o.ageDays / 30), healthy = count("active"), bad = count("sanctioned") + count("flagged") * 0.5;
  const raw = base * standing * age + Math.min(p.capacity.max, healthy * 0.5) - bad * 2;
  const total = Math.max(0, Math.min(p.capacity.max, Math.floor(raw)));
  return { total, remaining: Math.max(0, total - o.usedThisWindow), inputs: { base, standing: +standing.toFixed(2), age: +age.toFixed(2), healthyInvitees: healthy, penalised: bad } };
};
/** Splits the network's admission budget between sponsored invites and the public queue. */
export const admissionSplit = (budget: number, p = defaultSponsorPolicy) => { const open = Math.ceil(budget * p.capacity.openReserve); return { open, sponsored: budget - open }; };

// ================= shared risk =================
export interface Incident { id: string; invitee: string; severity: number /* 0..1 */; /** reputation points the invitee lost */ inviteeLoss: number; diligence?: { sponsorFlagged?: boolean; priorGoodDays?: number }; at: number; /** the sponsor chain, nearest first (generation 0 = direct sponsor) */ chain: string[] }
/** Penalty each sponsor in the chain takes. Bounded by: a generation fraction (decays to 0), the per-incident cap, a per-sponsor window cap, never more than the invitee lost, reduced by diligence, and never permanent (the caller records it as decaying evidence). */
export const sharedRisk = (inc: Incident, spent: Record<string, number> /* sponsor -> shared penalty in the current window */, p = defaultSponsorPolicy) => {
  const diligence = (inc.diligence?.sponsorFlagged ? 0.5 : 1) * ((inc.diligence?.priorGoodDays ?? 0) >= 90 ? 0.5 : 1); // flagged it themselves, or an isolated incident after a long good record
  return inc.chain.map((sponsor, gen) => {
    const frac = p.risk.generation[gen] ?? 0, raw = inc.inviteeLoss * frac * inc.severity * diligence;
    const left = Math.max(0, p.risk.perWindowCap - (spent[sponsor] ?? 0)), pen = Math.max(0, Math.min(raw, inc.inviteeLoss, p.risk.perIncidentCap, left));
    return { sponsor, generation: gen, fraction: frac, penalty: +pen.toFixed(4), why: { raw: +raw.toFixed(4), diligence, capped: pen < raw } };
  }).filter((x) => x.penalty > 0);
};

// ================= lifecycle =================
/** A sponsor stays exposed to an invitee's verified incidents until the cooling period after the sponsorship ended; incidents verified from before the end still count. */
export const exposed = (s: Sponsorship, incidentAt: number, p = defaultSponsorPolicy) => incidentAt >= s.at && (!s.ended || incidentAt <= s.ended.at + p.risk.coolingDays * DAY);
export const end = (s: Sponsorship, why: NonNullable<Sponsorship["ended"]>["why"], now = Date.now(), log?: AuditLog) => { s.ended = { at: now, why }; log?.append("sponsorship-ended", { id: s.id, why }, s.sponsor); return s; };
/** Revoked sponsor: invitees are NOT punished; they keep standing and are re-parented, with a short probation only if the sponsor was revoked for misconduct. */
export const reparentOnRevoke = (invitees: { node: string; standing: number }[], newParent: string, forMisconduct: boolean) => invitees.map((i) => ({ node: i.node, parent: newParent, standing: i.standing, shortProbationDays: forMisconduct ? 7 : 0 }));
/** Credit the sponsor earns from an invitee's milestones: capped, and nothing from invitees whose interactions are mostly inside the sponsor's own tree. */
export const sponsorBonus = (invitees: { milestones: number; insideTreeShare: number }[], p = defaultSponsorPolicy) => Math.min(p.creditCap, invitees.filter((i) => i.insideTreeShare <= p.insideTreeShare).reduce((s, i) => s + i.milestones, 0));
/** Cyclic vouching / mutual sponsor rings: any cycle in the sponsor graph (sponsor -> invitee). */
export const sponsorCycles = (edges: { sponsor: string; invitee: string }[]) => {
  const next = new Map<string, string[]>(); for (const e of edges) (next.get(e.sponsor) ?? next.set(e.sponsor, []).get(e.sponsor)!).push(e.invitee);
  const out: string[][] = [], state = new Map<string, number>(), stack: string[] = [];
  const dfs = (n: string) => { state.set(n, 1); stack.push(n); for (const m of next.get(n) ?? []) { if (state.get(m) === 1) out.push(stack.slice(stack.indexOf(m))); else if (!state.get(m)) dfs(m); } stack.pop(); state.set(n, 2); };
  for (const n of next.keys()) if (!state.get(n)) dfs(n);
  return out;
};
