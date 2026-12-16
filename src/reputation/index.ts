/** Reputation: a pure, versioned function of an evidence ledger. Anyone holding the ledger recomputes the same numbers. */
export const ALGO = "rep/1";
export const DIMS = ["training", "reliability", "aggregation", "relay", "data", "review", "conduct"] as const;
export type Dim = (typeof DIMS)[number];

/** One signed ledger record. `verified` = the outcome was checked by something the node does not control (duplicate-shard agreement, spot-check, a gold item, a validation-set eval); self-reported or peer-only evidence is not. */
export interface Evidence { id: string; node: string; dim: Dim; ok: boolean; at: number; /** task difficulty multiplier, default 1 */ difficulty?: number; verified?: boolean; /** counterparty or verifier */ by?: string; /** the failure came from the network, not behaviour (calibrated against the simulator's baselines) */ networkFault?: boolean }

export interface RepPolicy {
  halfLifeDays: Record<Dim, number>;
  /** a failure counts this many times a success: slow to gain, fast to lose */ failMult: number;
  /** unverified evidence counts this fraction */ unverified: number;
  /** the total effective weight any ONE counterparty can contribute per (node, dimension): rings of mutual accepts saturate */ pairCap: number;
  /** nodes with less effective evidence or younger than this are on probation */ probation: { minWeight: number; minAgeDays: number };
  /** capability -> thresholds on the conservative score (lower bound) */
  caps: Record<string, { dim: Dim; lo: number; minVerifiedWeight: number; minAgeDays: number; alsoNot?: { dim: Dim; below: number } }>;
}
export const defaultRep: RepPolicy = {
  halfLifeDays: { training: 30, reliability: 14, aggregation: 30, relay: 14, data: 45, review: 60, conduct: 180 },
  failMult: 4, unverified: 0.25, pairCap: 3, probation: { minWeight: 8, minAgeDays: 7 },
  caps: {
    relay: { dim: "relay", lo: 0.6, minVerifiedWeight: 10, minAgeDays: 14, alsoNot: { dim: "conduct", below: 0.4 } },
    orchestrate: { dim: "aggregation", lo: 0.7, minVerifiedWeight: 20, minAgeDays: 30, alsoNot: { dim: "conduct", below: 0.5 } },
    invite: { dim: "conduct", lo: 0.5, minVerifiedWeight: 5, minAgeDays: 14 },
  },
};
const DAY = 86_400_000;

export interface Score { mean: number; lo: number; hi: number; weight: number; verifiedWeight: number; excused: number; n: number }
const prior = 1; // uninformative Beta(1,1): a new node has mean 0.5 and a very wide interval, so its lower bound (what privilege uses) is low
/** Evidence weight after difficulty, verification and the per-counterparty cap. */
const weigh = (evs: Evidence[], p: RepPolicy) => {
  const raw = evs.map((e) => (e.difficulty ?? 1) * (e.verified ? 1 : p.unverified)), pair = new Map<string, number>();
  evs.forEach((e, i) => { const k = `${e.by ?? "self"}|${e.dim}`; pair.set(k, (pair.get(k) ?? 0) + raw[i]!); });
  return evs.map((e, i) => { const tot = pair.get(`${e.by ?? "self"}|${e.dim}`)!; return raw[i]! * (e.by && !e.verified ? Math.min(1, p.pairCap / tot) : 1); }); // only peer evidence is pair-capped; verified checks are independent by construction
};
export const score = (evs: Evidence[], dim: Dim, now: number, p: RepPolicy = defaultRep): Score => {
  const mine = evs.filter((e) => e.dim === dim), w = weigh(mine, p), hl = p.halfLifeDays[dim] * DAY;
  let a = prior, b = prior, tw = 0, vw = 0, ex = 0;
  mine.forEach((e, i) => {
    if (e.networkFault && !e.ok) { ex++; return; } // not misconduct
    const d = 0.5 ** (Math.max(0, now - e.at) / hl), x = w[i]! * d;
    if (e.ok) a += x; else b += x * (e.verified ? p.failMult : 1); // only checked failures are amplified: nobody can multiply an accusation they cannot prove
    tw += x; if (e.verified) vw += x;
  });
  const n = a + b, mean = a / n, sd = Math.sqrt((a * b) / (n * n * (n + 1)));
  return { mean, lo: Math.max(0, mean - 1.64 * sd), hi: Math.min(1, mean + 1.64 * sd), weight: tw, verifiedWeight: vw, excused: ex, n: mine.length };
};
export const profile = (evs: Evidence[], node: string, since: number, now: number, p: RepPolicy = defaultRep) => {
  const mine = evs.filter((e) => e.node === node), dims = Object.fromEntries(DIMS.map((d) => [d, score(mine, d, now, p)])) as Record<Dim, Score>;
  const total = DIMS.reduce((s, d) => s + dims[d].weight, 0), age = (now - since) / DAY;
  return { node, algo: ALGO, dims, ageDays: age, probation: total < p.probation.minWeight || age < p.probation.minAgeDays };
};
export type Profile = ReturnType<typeof profile>;

/** Reputation gates a capability; roles and quorum (#41/#42) still decide whether it is granted. */
export const qualifies = (pr: Profile, cap: string, p: RepPolicy = defaultRep) => {
  const r = p.caps[cap]; if (!r) return { ok: false, missing: [`unknown capability ${cap}`] };
  const s = pr.dims[r.dim], missing: string[] = [];
  if (pr.probation) missing.push("still on probation");
  if (s.lo < r.lo) missing.push(`${r.dim} lower bound ${s.lo.toFixed(2)} < ${r.lo}`);
  if (s.verifiedWeight < r.minVerifiedWeight) missing.push(`verified ${r.dim} evidence ${s.verifiedWeight.toFixed(1)} < ${r.minVerifiedWeight}`);
  if (pr.ageDays < r.minAgeDays) missing.push(`identity age ${pr.ageDays.toFixed(0)}d < ${r.minAgeDays}d`);
  if (r.alsoNot && pr.dims[r.alsoNot.dim].mean < r.alsoNot.below) missing.push(`${r.alsoNot.dim} score too low`);
  return { ok: !missing.length, missing };
};
/** Capabilities a node holds are re-checked on every recompute: a collapse in the score takes them away (demotion). */
export const entitled = (pr: Profile, p: RepPolicy = defaultRep) => Object.keys(p.caps).filter((c) => qualifies(pr, c, p).ok);

/** Coarse public tier; the detailed history is visible only to the node and permitted roles. */
export const tier = (pr: Profile) => (pr.probation ? "new" : Math.min(...DIMS.map((d) => (pr.dims[d].n ? pr.dims[d].mean : 1))) < 0.4 ? "flagged" : entitled(pr).length >= 2 ? "trusted" : "established");

/** Replay the ledger to show what each record did to the score ("why did my score change"). */
export const explain = (evs: Evidence[], node: string, dim: Dim, now: number, p: RepPolicy = defaultRep) => {
  const mine = evs.filter((e) => e.node === node && e.dim === dim).sort((x, y) => x.at - y.at), out: { id: string; ok: boolean; at: number; excused: boolean; delta: number; after: number }[] = [];
  let prev = score([], dim, now, p).lo;
  mine.forEach((e, i) => { const s = score(mine.slice(0, i + 1), dim, now, p); out.push({ id: e.id, ok: e.ok, at: e.at, excused: !!e.networkFault && !e.ok, delta: s.lo - prev, after: s.lo }); prev = s.lo; });
  return out;
};

/** Sponsor credit for invitees' milestones: modest and capped, so farming invitees pays a bounded amount. */
export const sponsorCredit = (invitees: Profile[], cap = 10) => Math.min(cap, invitees.reduce((s, pr) => s + (entitled(pr).length ? 1 : 0) * 2 + (pr.probation ? 0 : 0.5), 0));
/** Spot-check rate: trust lowers it but never to zero (so "trust then betray" is still caught); bounded weight in robust aggregation. */
export const verifyRate = (pr: Profile) => Math.max(0.05, 1 - pr.dims.training.lo);
export const aggregationWeight = (pr: Profile) => Math.min(1.5, Math.max(0.5, 0.5 + pr.dims.training.lo));
/** Collusion hint: groups of nodes whose evidence comes (almost) only from each other. */
export const suspectedRings = (evs: Evidence[], minSize = 3) => {
  const peers = new Map<string, Set<string>>();
  for (const e of evs) if (e.by && !e.verified) (peers.get(e.node) ?? peers.set(e.node, new Set()).get(e.node)!).add(e.by);
  const seen = new Set<string>(), out: string[][] = [];
  for (const [n] of peers) { if (seen.has(n)) continue; const grp = new Set([n]), q = [n]; while (q.length) for (const m of peers.get(q.pop()!) ?? []) if (!grp.has(m) && peers.has(m) && [...(peers.get(m) ?? [])].some((x) => grp.has(x))) { grp.add(m); q.push(m); } grp.forEach((x) => seen.add(x)); if (grp.size >= minSize && evs.filter((e) => grp.has(e.node) && e.verified).length === 0) out.push([...grp].sort()); }
  return out;
};
