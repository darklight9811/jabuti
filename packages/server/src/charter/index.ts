import { sha256, sign, verify, type Identity } from "../governance/index.ts";
import { AuditLog } from "../identity/index.ts";

// ================= proposals (RFC-style) =================
export type Kind = "model" | "data-policy" | "licence" | "roots" | "quorum" | "charter" | "other";
/** Share of eligible voters that must approve: ordinary changes need a simple majority, critical ones 2/3, the charter itself 3/4. */
export const THRESHOLD: Record<Kind, number> = { model: 0.5, "data-policy": 2 / 3, licence: 2 / 3, roots: 2 / 3, quorum: 2 / 3, charter: 0.75, other: 0.5 };
export interface Rfc { id: string; kind: Kind; title: string; body: string; by: string; at: number; closes: number; conflicts: string[]; votes: Record<string, boolean>; status: "open" | "accepted" | "rejected" | "expired" }

/** Proposals, recusal for conflicts of interest and tallies, with every step in the hash-chained audit log. Eligible voters are the roots/maintainers (passed in) and a vote needs the voter's signature. */
export class Proposals {
  readonly items = new Map<string, Rfc>();
  constructor(readonly log: AuditLog, private voters: () => Record<string, string> /* node -> public key */, private now = () => Date.now()) {}
  propose(by: string, kind: Kind, title: string, body: string, opts: { days?: number; conflicts?: string[] } = {}) {
    if (!this.voters()[by]) throw new Error("only maintainers may propose");
    const id = sha256(`${by}|${title}|${this.now()}`).slice(0, 12), r: Rfc = { id, kind, title, body, by, at: this.now(), closes: this.now() + (opts.days ?? 14) * 86_400_000, conflicts: opts.conflicts ?? [], votes: {}, status: "open" };
    this.items.set(id, r); this.log.append("rfc-proposed", { id, kind, title, conflicts: r.conflicts }, by);
    return r;
  }
  static voteMsg = (id: string, approve: boolean) => `jabuti-rfc|${id}|${approve}`;
  static sign = (who: Identity, id: string, approve: boolean) => sign(who, Proposals.voteMsg(id, approve));
  async vote(id: string, node: string, approve: boolean, sig: string) {
    const r = this.get(id), key = this.voters()[node];
    if (!key) throw new Error("not an eligible voter");
    if (r.conflicts.includes(node)) throw new Error("recused: declared conflict of interest");
    if (!(await verify(key, Proposals.voteMsg(id, approve), sig).catch(() => false))) throw new Error("bad vote signature");
    r.votes[node] = approve; this.log.append("rfc-vote", { id, approve }, node);
    return this.tally(id);
  }
  get(id: string) { const r = this.items.get(id); if (!r) throw new Error("unknown proposal"); if (r.status === "open" && this.now() > r.closes) { r.status = "expired"; this.log.append("rfc-expired", { id }, r.by); } if (r.status !== "open") throw new Error(`proposal is ${r.status}`); return r; }
  /** Accepted as soon as approvals reach the threshold of eligible (non-recused) voters; rejected as soon as it can no longer be reached. */
  tally(id: string) {
    const r = this.items.get(id)!, eligible = Object.keys(this.voters()).filter((n) => !r.conflicts.includes(n)).length;
    const yes = Object.values(r.votes).filter(Boolean).length, no = Object.values(r.votes).length - yes, t = THRESHOLD[r.kind], need = t === 0.5 ? Math.floor(eligible / 2) + 1 : Math.ceil(t * eligible - 1e-9); // simple majority is strictly more than half
    if (yes >= need) { r.status = "accepted"; this.log.append("rfc-accepted", { id, yes, no, eligible }, r.by); }
    else if (eligible - no < need) { r.status = "rejected"; this.log.append("rfc-rejected", { id, yes, no, eligible }, r.by); }
    return { status: r.status, yes, no, eligible, need };
  }
}

// ================= licence compatibility =================
/** ASSUMPTION-LEVEL matrix (a draft for legal review, not advice): can material under `input` licence be used to train a model released under `out`? */
const PERMISSIVE = ["CC0-1.0", "MIT", "Apache-2.0", "BSD-3-Clause", "CC-BY-4.0", "public-domain"];
const SHARE_ALIKE = ["CC-BY-SA-4.0", "GPL-3.0", "AGPL-3.0"];
const NON_COMMERCIAL = ["CC-BY-NC-4.0", "CC-BY-NC-SA-4.0", "CC-BY-NC-ND-4.0"];
export interface Finding { source: string; license: string; level: "ok" | "warn" | "block"; why: string }
export const checkLicences = (inputs: { id: string; license?: string; kind?: "data" | "base" }[], out: { license: string; commercialUse: boolean }) => {
  const f: Finding[] = [];
  for (const s of inputs) {
    const l = s.license ?? "(none)", add = (level: Finding["level"], why: string) => f.push({ source: s.id, license: l, level, why });
    if (!s.license) add("block", "no licence recorded: provenance missing, cannot be used");
    else if (PERMISSIVE.includes(s.license)) add("ok", "permissive: keep attribution in the model card");
    else if (SHARE_ALIKE.includes(s.license)) add(out.license === s.license ? "ok" : "warn", out.license === s.license ? "share-alike satisfied" : "share-alike: whether model weights are derivative works is unsettled; needs legal review");
    else if (NON_COMMERCIAL.includes(s.license)) add(out.commercialUse ? "block" : "warn", out.commercialUse ? "non-commercial licence conflicts with commercial use of the model" : "allowed for a non-commercial release only");
    else if (/llama|gemma|openrail|rail/i.test(s.license)) add(s.kind === "base" ? "warn" : "ok", s.kind === "base" ? "base-model terms flow down (acceptable-use, naming, size limits): the model must carry them" : "custom terms: read them");
    else add("warn", "unrecognised licence: needs review");
  }
  return { ok: !f.some((x) => x.level === "block"), findings: f };
};

// ================= release gate and yank =================
export interface ReleaseRecord { ref: string; type: "nightly" | "stable" | "emergency"; version: string; gatesPassed: string[]; approvals: string[]; card?: { gaps: string[] }; licences?: { ok: boolean } }
export const REQUIRED_GATES = ["evals", "safety", "culture", "regression"];
/** Everything a stable release needs before the root may sign it. Nightly builds are allowed with fewer checks but are labelled experimental. */
export const releaseBlockers = (r: ReleaseRecord, k: number) => {
  const b: string[] = [];
  if (r.type === "nightly") return b;
  for (const g of REQUIRED_GATES) if (r.type === "stable" && !r.gatesPassed.includes(g)) b.push(`gate not passed: ${g}`);
  if (r.type === "stable" && new Set(r.approvals).size < k) b.push(`needs ${k} root approvals, has ${new Set(r.approvals).size}`);
  if (r.type === "emergency" && r.approvals.length < 1) b.push("emergency fix needs at least one root approval (post-hoc review required)");
  if (r.type === "stable" && !r.card) b.push("model card missing");
  if (r.card?.gaps.length && r.type === "stable") b.push(`model card has gaps: ${r.card.gaps.join(", ")}`);
  if (r.type === "stable" && !r.licences?.ok) b.push("licence compatibility check missing or failing");
  return b;
};

export interface YankNotice { ref: string; reason: string; at: number; by: string; sig: string; emergency?: boolean }
const ymsg = (n: Omit<YankNotice, "sig">) => `jabuti-yank|${n.ref}|${n.reason}|${n.at}|${n.by}|${!!n.emergency}`;
export const signYank = async (root: Identity, ref: string, reason: string, emergency = false, at = Date.now()): Promise<YankNotice> => { const n = { ref, reason, at, by: root.publicKey, emergency }; return { ...n, sig: await sign(root, ymsg(n)) }; };
export const verifyYank = (n: YankNotice, trusted: string[]) => trusted.includes(n.by) ? verify(n.by, ymsg(n), n.sig).catch(() => false) : Promise.resolve(false);
/** Receivers pick the newest published version that has not been yanked. */
export const resolveVersion = (published: { ref: string; at: number }[], yanked: Set<string>) => [...published].filter((p) => !yanked.has(p.ref)).sort((a, b) => b.at - a.at)[0];

// ================= data rights (LGPD) =================
export type RightKind = "access" | "correct" | "delete" | "takedown";
export interface RightsRequest { id: string; kind: RightKind; subject: string; sources: { source: string; sampleId?: string }[]; at: number; dueAt: number; status: "received" | "in-progress" | "done" | "refused"; affected?: { mixtures: string[]; checkpoints: { ref: string; action: string }[] }; counter?: string }
export const SLA_DAYS = 15; // LGPD art. 19 gives 15 days for a full declaration: a draft assumption, review with counsel
export class DataRights {
  readonly items: RightsRequest[] = [];
  constructor(readonly log: AuditLog, private now = () => Date.now()) {}
  /** `subject` is stored hashed: the request queue must not become a list of people. */
  receive(kind: RightKind, subject: string, sources: RightsRequest["sources"]) {
    const r: RightsRequest = { id: sha256(`${kind}|${subject}|${this.now()}`).slice(0, 12), kind, subject: sha256(subject).slice(0, 16), sources, at: this.now(), dueAt: this.now() + SLA_DAYS * 86_400_000, status: "received" };
    this.items.push(r); this.log.append("rights-request", { id: r.id, kind, sources: sources.map((s) => s.source) }, "intake");
    return r;
  }
  /** Marks mixtures that use an affected source, and checkpoints trained on those mixtures; each gets a documented action (retrain, drop adapter, unlearn, or a stated limitation). */
  assess(id: string, mixtures: Record<string, string[]>, checkpoints: { ref: string; mixture: string; adapter?: boolean }[]) {
    const r = this.items.find((x) => x.id === id); if (!r) throw new Error("unknown request");
    if (r.kind === "access" || r.kind === "correct") { r.status = "in-progress"; return r; }
    const srcs = new Set(r.sources.map((s) => s.source)), ms = Object.entries(mixtures).filter(([, s]) => s.some((x) => srcs.has(x))).map(([m]) => m);
    r.affected = { mixtures: ms, checkpoints: checkpoints.filter((c) => ms.includes(c.mixture)).map((c) => ({ ref: c.ref, action: c.adapter ? "remove the adapter and retrain it without the data" : "next scheduled retrain excludes the data; documented limitation until then (targeted unlearning is research-grade)" })) };
    r.status = "in-progress"; this.log.append("rights-assessed", { id, mixtures: ms, checkpoints: r.affected.checkpoints.length }, "intake");
    return r;
  }
  close(id: string, status: "done" | "refused", note: string) { const r = this.items.find((x) => x.id === id)!; r.status = status; this.log.append("rights-closed", { id, status, note }, "intake"); return r; }
  overdue() { return this.items.filter((r) => r.status !== "done" && r.status !== "refused" && this.now() > r.dueAt); }
  /** Anonymous counts for the transparency report. */
  counts() { const c: Record<string, number> = {}; for (const r of this.items) c[`${r.kind}:${r.status}`] = (c[`${r.kind}:${r.status}`] ?? 0) + 1; return c; }
}

/** Transparency report generated purely from the audit log. */
export const transparencyReport = (log: AuditLog, rights: DataRights) => {
  const by: Record<string, number> = {};
  for (const e of log.entries) by[e.type] = (by[e.type] ?? 0) + 1;
  return { events: log.entries.length, byType: by, rights: rights.counts(), overdue: rights.overdue().length, yanks: by["yank"] ?? 0, releases: by["release"] ?? 0 };
};
