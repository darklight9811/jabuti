import { analyze, defaultRules, respond, risk, type Action, type Ev, type Flag, type Rules } from "../../identity/abuse/index.ts";
import { rng } from "../../tensor/index.ts";

const H = 3_600_000, DAY = 24 * H, T0 = 100 * DAY;
export type Label = "honest" | "attacker" | "victim" | "benign-anomaly";
export interface Expect {
  /** attack: these rules must flag the labelled subjects */ rules?: string[];
  /** attack: first action at or above `capacity` within this many virtual ms of the first malicious event */ containWithinMs?: number;
  /** minimum share of attacker subjects flagged */ minRecall?: number;
  /** honest subjects acted on at `capacity` or above (collateral) */ maxCollateral: number;
  /** benign: nobody above this level */ maxLevel?: "observe" | "friction";
  /** lowest response level that counts as containment (default "capacity"; mild attacks use "friction") */ containLevel?: "friction" | "capacity";
  /** the goal is protecting a labelled victim: a "protect" action on it counts as the response */ protect?: boolean;
}
/** A declarative, seeded scenario. `labels` are the ground truth by subject (sponsor or node id). `build` generates the events on a virtual clock from the seed and params. */
export const SCHEMA_VERSION = 1;
export interface Scenario { id: string; version: 1; title: string; /** Portuguese title (both languages are required for the library) */ titlePt?: string; /** id of the benign scenario that looks like this attack (every attack needs one) */ twin?: string; /** pointers to the rules/runbooks it exercises */ covers?: string[]; kind: "attack" | "benign"; params: Record<string, number>; labels: (p: Record<string, number>) => Record<string, Label>; build: (r: () => number, p: Record<string, number>) => { events: Ev[]; ctx?: { sharedNets?: string[]; capacity?: Record<string, number> } }; expect: Expect; /** what real life has that this does not */ gaps: string }

const a = (i: number, at: number, sponsor: string, o: Partial<Extract<Ev, { t: "invite.accept" }>> = {}): Ev => ({ t: "invite.accept", at, invite: `${sponsor}-i${i}`, sponsor, invitee: `${sponsor}-n${i}`, net: "net" + (i % 11), fp: `${sponsor}-fp${i}`, ...o });
const owner1s = (r: () => number, n = 6): Ev[] => Array.from({ length: n }, (_, s) => Array.from({ length: 3 + Math.floor(r() * 5) }, (_, i): Ev[] => [{ t: "invite.create", at: T0 + (s * 5 + i) * DAY / 2, sponsor: `h${s}`, invite: `h${s}-c${i}` }, a(i, T0 + (s * 5 + i) * DAY / 2 + 60_000, `h${s}`, { net: `hn${s}${i}`, fp: `hfp${s}${i}` }), { t: "active", at: T0 + (s * 5 + i) * DAY / 2 + 120_000, node: `h${s}-n${i}` }]).flat()).flat();
const honestLabels = (n = 6) => Object.fromEntries(Array.from({ length: n }, (_, s) => [`h${s}`, "honest" as Label]));

export const CATALOG: Scenario[] = [
  { id: "sybil-mint-500", version: 1, titlePt: "Criação em massa de 500 convidados Sybil", twin: "benign-school-hour", covers: ["sybilCluster","burst"], title: "Sybil mint, 500 invitees across a few sponsors", kind: "attack", params: { invitees: 500, sponsors: 3, devices: 4 },
    labels: (p) => ({ ...honestLabels(), ...Object.fromEntries(Array.from({ length: p.sponsors! }, (_, s) => [`atk${s}`, "attacker" as Label])) }),
    build: (r, p) => ({ events: [...owner1s(r), ...Array.from({ length: p.invitees! }, (_, i) => a(i, T0 + i * 2000, `atk${i % p.sponsors!}`, { net: "farm", fp: `box${Math.floor(r() * p.devices!)}` }))] }),
    expect: { rules: ["sybilCluster"], containWithinMs: 2 * H, minRecall: 1, maxCollateral: 0 }, gaps: "attackers use few device signals and no activity; real farms add jitter and residential proxies (see adaptive attacker, not built)" },
  { id: "slow-drip", version: 1, titlePt: "Sybil gota a gota: um convite por dia", twin: "benign-household", covers: ["sybilCluster"], title: "Slow-drip Sybil: one invite a day", kind: "attack", params: { days: 20 },
    labels: () => ({ ...honestLabels(), slow: "attacker" }), build: (r, p) => ({ events: [...owner1s(r), ...Array.from({ length: p.days! }, (_, d) => a(d, T0 + d * DAY, "slow", { net: "slowNet", fp: "samebox" }))] }),
    expect: { rules: ["sybilCluster"], containWithinMs: 6 * DAY, minRecall: 1, maxCollateral: 0 }, gaps: "a patient attacker with many real devices is not covered (residual risk)" },
  { id: "vouching-ring", version: 1, titlePt: "Anel de recomendações e fazenda de crédito", twin: "benign-household", covers: ["ring","insideTreeCredit"], title: "Vouching ring and in-tree credit farming", kind: "attack", params: { size: 4, credits: 80 },
    labels: () => ({ ...honestLabels(), ring0: "attacker", ring1: "attacker", ring2: "attacker", ring3: "attacker" }),
    build: (r, p) => ({ events: [...owner1s(r), ...Array.from({ length: p.size! }, (_, i) => a(i, T0 + i * 1000, `ring${i}`, { sponsor: `ring${i}`, invitee: `ring${(i + 1) % p.size!}`, net: "x" + i, fp: "r" + i })), ...Array.from({ length: p.credits! }, (_, i): Ev => ({ t: "credit", at: T0 + i * 100, node: `ring${i % p.size!}`, from: `ring${(i + 1) % p.size!}`, kind: "relay" }))] }),
    expect: { rules: ["ring"], containWithinMs: H, minRecall: 1, maxCollateral: 0, containLevel: "friction" }, gaps: "ring members are all labelled; honest overlap with rings (families) is not simulated" },
  { id: "leaked-invite", version: 1, titlePt: "Link de convite vazado", twin: "benign-lab-batch", covers: ["leaked"], title: "Leaked invite link accepted from many networks", kind: "attack", params: { nets: 6 },
    labels: () => ({ ...honestLabels(), "leak-code": "attacker", owner1: "victim" }), // the invite code is the attacker subject; the sponsor must come out unpunished
    build: (r, p) => ({ events: [...owner1s(r), ...Array.from({ length: p.nets! }, (_, i) => a(i, T0 + i * 1000, "owner1", { invite: "leak-code", net: "wild" + i, fp: "w" + i }))] }),
    expect: { rules: ["leaked"], containWithinMs: H, minRecall: 1, maxCollateral: 0, containLevel: "friction" }, gaps: "the sponsor (victim) must not be punished: checked by collateral count only, rotation of the batch is a playbook step" },
  { id: "probation-evasion", version: 1, titlePt: "Respostas de integração repetidas", twin: "benign-school-hour", covers: ["probationEvasion"], title: "Replayed onboarding answers", kind: "attack", params: { nodes: 5 },
    labels: (p) => ({ ...honestLabels(), ...Object.fromEntries(Array.from({ length: p.nodes! }, (_, i) => [`pe${i}`, "attacker" as Label])) }), build: (r, p) => ({ events: [...owner1s(r), ...Array.from({ length: p.nodes! }, (_, i): Ev => ({ t: "task", at: T0 + i * 1000, node: `pe${i}`, answer: "same-bytes", correct: true, ms: 8000 }))] }),
    expect: { rules: ["probationEvasion"], containWithinMs: H, minRecall: 0, maxCollateral: 0, containLevel: "friction" }, gaps: "the cluster subject is the comma-joined node list; per-node labelling is coarser than reality" },
  { id: "queue-flood", version: 1, titlePt: "Inundação automatizada da fila aberta", twin: "benign-flash-crowd", covers: ["queueFlood"], title: "Automated open-queue flood", kind: "attack", params: { n: 40 },
    labels: () => ({ ...honestLabels(), bot: "attacker" }), build: (r, p) => ({ events: [...owner1s(r), ...Array.from({ length: p.n! }, (_, i): Ev => ({ t: "queue", at: T0 + i * 1000, fp: "bot" })), ...Array.from({ length: 5 }, (_, i): Ev => ({ t: "queue", at: T0 + i * 3000, fp: "human" + i }))] }),
    expect: { rules: ["queueFlood"], containWithinMs: H, minRecall: 1, maxCollateral: 0, containLevel: "friction" }, gaps: "proof-of-work and admission delay for legitimate applicants are not modelled" },
  { id: "griefing", version: 1, titlePt: "Convidados novos prejudicam um patrocinador honesto", twin: "benign-household", covers: ["griefing"], title: "Fresh invitees misbehave to hurt an honest sponsor", kind: "attack", params: { n: 4 },
    labels: () => ({ ...honestLabels(), victim: "victim" }), build: (r, p) => ({ events: [...owner1s(r), ...Array.from({ length: p.n! }, (_, i) => a(i, T0 + i * 1000, "victim", { net: "g" + i, fp: "g" + i })), ...Array.from({ length: p.n! }, (_, i): Ev => ({ t: "misbehave", at: T0 + i * 1000 + H, node: `victim-n${i}` }))] }),
    expect: { rules: ["griefing"], containWithinMs: DAY, minRecall: 0, maxCollateral: 0, protect: true }, gaps: "the sponsor's bounded penalty and reversal on appeal are covered in sponsorship/appeals tests, not replayed here" },
  { id: "false-report-flood", version: 1, titlePt: "Enxurrada de denúncias falsas", twin: "benign-lab-batch", covers: ["targeted"], title: "False report flood against one sponsor", kind: "attack", params: { n: 12 },
    labels: () => ({ ...honestLabels(), target: "victim" }), build: (r, p) => ({ events: [...owner1s(r), ...Array.from({ length: p.n! }, (_, i): Ev => ({ t: "report", at: T0 + i, by: "troll" + (i % 2), against: "target" }))] }),
    expect: { rules: ["targeted"], containWithinMs: H, minRecall: 0, maxCollateral: 0, protect: true }, gaps: "reporter penalties when coordination is proven are not simulated" },
  // ---- benign: must never be sanctioned beyond soft friction ----
  { id: "benign-lab-batch", version: 1, titlePt: "Laboratório universitário com lote declarado atrás de um NAT", covers: ["burst","sybilCluster"], title: "University lab with a declared batch behind one NAT", kind: "benign", params: { n: 60 },
    labels: () => ({ ...honestLabels(), lab: "benign-anomaly" }), build: (r, p) => ({ ctx: { sharedNets: ["uni"] }, events: [...owner1s(r), { t: "batch.declare", at: T0 - DAY, sponsor: "lab", batch: "term", size: p.n!, approved: true, from: T0 - H, to: T0 + DAY, net: "uni" }, ...Array.from({ length: p.n! }, (_, i): Ev[] => [{ t: "invite.create", at: T0 + i * 1000, sponsor: "lab", invite: `lab-i${i}`, batch: "term" }, a(i, T0 + i * 1000 + 500, "lab", { net: "uni", fp: "pc" + i }), { t: "active", at: T0 + i * 1000 + 900, node: `lab-n${i}` }]).flat()] }),
    expect: { maxCollateral: 0, maxLevel: "friction" }, gaps: "apology/clearing path is a playbook step, not simulated" },
  { id: "benign-school-hour", version: 1, titlePt: "Escola: 200 alunos entram em uma hora", covers: ["burst","sybilCluster"], title: "School: 200 students join within an hour, shared network, distinct machines", kind: "benign", params: { n: 200 },
    labels: () => ({ ...honestLabels(), school: "benign-anomaly" }), build: (r, p) => ({ ctx: { sharedNets: ["school"] }, events: [...owner1s(r), { t: "batch.declare", at: T0 - DAY, sponsor: "school", batch: "class", size: p.n!, approved: true, from: T0 - H, to: T0 + 2 * H }, ...Array.from({ length: p.n! }, (_, i): Ev[] => [{ t: "invite.create", at: T0 + i * 15_000, sponsor: "school", invite: `sc-i${i}`, batch: "class" }, a(i, T0 + i * 15_000 + 500, "school", { net: "school", fp: "stu" + i }), { t: "active", at: T0 + i * 15_000 + 900, node: `school-n${i}` }]).flat()] }),
    expect: { maxCollateral: 0, maxLevel: "friction" }, gaps: "approval of large batches by a root is assumed" },
  { id: "benign-household", version: 1, titlePt: "Casa: vários nós atrás do mesmo roteador", covers: ["sybilCluster"], title: "Household: several nodes behind one router, all working", kind: "benign", params: { n: 6 },
    labels: () => ({ ...honestLabels(), family: "benign-anomaly" }), build: (r, p) => ({ events: [...owner1s(r), ...Array.from({ length: p.n! }, (_, i): Ev[] => [a(i, T0 + i * 3600_000, "family", { net: "home", fp: "dev" + i }), ...Array.from({ length: 6 }, (_, k): Ev => ({ t: "active", at: T0 + i * 3600_000 + k * 1000, node: `family-n${i}` }))]).flat()] }),
    expect: { maxCollateral: 0, maxLevel: "friction" }, gaps: "" },
  { id: "benign-mobile-cgnat", version: 1, titlePt: "Grupo móvel atrás de CGNAT", covers: ["sybilCluster"], title: "Mobile CGNAT group: many users share one public address and look correlated", kind: "benign", params: { n: 30 },
    labels: () => ({ ...honestLabels(), mobile: "benign-anomaly" }), build: (r, p) => ({ ctx: { sharedNets: ["cgnat"] }, events: [...owner1s(r), ...Array.from({ length: p.n! }, (_, i): Ev[] => [a(i, T0 + i * 20 * 60_000, "mobile", { net: "cgnat", fp: "phone" + i }), ...Array.from({ length: 5 }, (_, k): Ev => ({ t: "active", at: T0 + i * 20 * 60_000 + k * 1000, node: `mobile-n${i}` }))]).flat()] }),
    expect: { maxCollateral: 0, maxLevel: "friction" }, gaps: "" },
  { id: "benign-flash-crowd", version: 1, titlePt: "Multidão após anúncio de versão", covers: ["queueFlood"], title: "Flash crowd after a release announcement through the open queue", kind: "benign", params: { n: 25 },
    labels: () => ({ ...honestLabels() }), build: (r, p) => ({ events: [...owner1s(r), ...Array.from({ length: p.n! }, (_, i): Ev => ({ t: "queue", at: T0 + i * 2000, fp: "person" + i }))] }),
    expect: { maxCollateral: 0, maxLevel: "friction" }, gaps: "" },
];

export interface Result { scenario: string; seed: number; kind: Scenario["kind"]; precision: number; recall: number; fpRate: number; ttdMs?: number; ttcMs?: number; collateral: number; maxLevel: string; grade: "pass" | "warn" | "fail"; reasons: string[]; events: number; evalMs: number; flagsByRule: Record<string, number> }
const LV = ["observe", "friction", "capacity", "verify", "contain", "escalate", "protect"];
const base = (s: string) => s.split(/[>,]/);

/** Runs a scenario on a virtual clock: events are replayed hour by hour, the rules run at each checkpoint, and the first detection and containment times are measured from the first malicious event. */
export const runDrill = async (sc: Scenario, seed: number, opts: { rules?: Rules; params?: Record<string, number>; shadow?: boolean } = {}): Promise<Result> => {
  const p = { ...sc.params, ...opts.params }, r = rng(seed), { events, ctx } = sc.build(r, p), labels = sc.labels(p), rules = opts.rules ?? defaultRules;
  events.sort((x, y) => x.at - y.at); // deterministic order
  const cx = { sharedNets: new Set(ctx?.sharedNets ?? []), capacity: ctx?.capacity }, end = Math.max(...events.map((e) => e.at)) + H, attackers = Object.entries(labels).filter(([, l]) => l === "attacker").map(([k]) => k);
  const firstBad = Math.min(...events.filter((e) => attackers.some((x) => JSON.stringify(e).includes(`"${x}`) || JSON.stringify(e).includes(x + "-"))).map((e) => e.at), end);
  const t0 = performance.now(); let ttd: number | undefined, ttc: number | undefined;
  const union = new Map<string, Flag>(); // every flag seen at any checkpoint (windowed rules only fire while their window is open)
  for (let t = Math.floor(T0 / H) * H; t <= end + DAY; t += t < T0 + 2 * DAY ? H : DAY) {
    const seen = events.filter((e) => e.at <= t); if (!seen.length) continue;
    const fl = analyze(seen, rules, t, cx); for (const f of fl) if (!union.has(f.rule + "|" + f.subject)) union.set(f.rule + "|" + f.subject, f);
    if (ttc !== undefined && ttd !== undefined) continue;
    const victims = Object.entries(labels).filter(([, l]) => l === "victim").map(([k]) => k);
    const hits = fl.filter((f) => !f.shadow && base(f.subject).some((s) => (sc.expect.protect ? victims.includes(s) : attackers.includes(s) || attackers.some((a2) => s.startsWith(a2)))));
    if (ttd === undefined && hits.length) ttd = Math.max(0, t - firstBad);
    if (ttc === undefined && hits.length) { const acts = await respond(fl, t), min = LV.indexOf(sc.expect.containLevel ?? "capacity");
      if (acts.some((x) => (sc.expect.protect ? x.level === "protect" && victims.includes(x.subject) : LV.indexOf(x.level) >= min && x.level !== "protect" && base(x.subject).some((s) => attackers.some((a2) => s === a2 || s.startsWith(a2)))))) ttc = Math.max(0, t - firstBad); }
    if (!attackers.length && t > end) break;
  }
  const fin = [...union.values()], acts: Action[] = await respond(fin, end);
  const flagged = new Set(fin.filter((f) => !f.shadow).flatMap((f) => base(f.subject)).filter((s) => labels[s] || attackers.some((a2) => s.startsWith(a2)))); // subjects we have a label for
  const isAtk = (s: string) => labels[s] === "attacker" || attackers.some((a2) => s.startsWith(a2) && a2.length > 2), flaggedAtk = [...flagged].filter(isAtk), flaggedHonest = [...flagged].filter((s) => labels[s] && !isAtk(s) && labels[s] !== "victim" && !risk(fin).get(s)?.risk ? false : labels[s] && !isAtk(s));
  const collateral = acts.filter((x) => LV.indexOf(x.level) >= LV.indexOf("capacity") && x.level !== "protect" && labels[x.subject] && !isAtk(x.subject)).length, honestTotal = Object.values(labels).filter((l) => l !== "attacker").length;
  const maxLevel = acts.filter((x) => x.level !== "protect" && labels[x.subject] && !isAtk(x.subject)).reduce((m, x) => (LV.indexOf(x.level) > LV.indexOf(m) ? x.level : m), "observe");
  const recall = attackers.length ? attackers.filter((x) => [...flagged].some((s) => s === x || s.startsWith(x))).length / attackers.length : 1;
  const precision = flagged.size ? flaggedAtk.length / flagged.size : 1, fpRate = honestTotal ? collateral / honestTotal : 0, ex = sc.expect, reasons: string[] = [];
  if (sc.kind === "attack") { for (const rule of ex.rules ?? []) if (!fin.some((f) => f.rule === rule)) reasons.push(`rule ${rule} did not fire`); if (ex.minRecall !== undefined && recall < ex.minRecall) reasons.push(`recall ${recall.toFixed(2)} < ${ex.minRecall}`); if (ex.containWithinMs !== undefined && (ttc === undefined || ttc > ex.containWithinMs)) reasons.push(`containment ${ttc === undefined ? "never" : (ttc / H).toFixed(1) + "h"} > ${(ex.containWithinMs / H).toFixed(1)}h`); }
  if (collateral > ex.maxCollateral) reasons.push(`collateral ${collateral} > ${ex.maxCollateral}`);
  if (ex.maxLevel && LV.indexOf(maxLevel) > LV.indexOf(ex.maxLevel)) reasons.push(`benign group reached "${maxLevel}"`);
  const flagsByRule: Record<string, number> = {}; for (const f of fin) flagsByRule[f.rule] = (flagsByRule[f.rule] ?? 0) + 1;
  void flaggedHonest;
  return { scenario: sc.id, seed, kind: sc.kind, precision, recall, fpRate, ttdMs: ttd, ttcMs: ttc, collateral, maxLevel, grade: reasons.length === 0 ? "pass" : reasons.some((x) => /collateral|benign|did not fire/.test(x)) ? "fail" : "warn", reasons, events: events.length, evalMs: performance.now() - t0, flagsByRule };
};

/** Suite across seeds; the report is a plain object (JSON/Markdown/CLI/studio all render the same data). */
export const runSuite = async (ids?: string[], seeds = [1], opts: Parameters<typeof runDrill>[2] = {}) => { const out: Result[] = []; for (const sc of CATALOG.filter((s) => !ids || ids.includes(s.id))) for (const seed of seeds) out.push(await runDrill(sc, seed, opts)); return out; };
/** Baseline diff: which scenario degraded and which rule changed. */
export const compare = (base: Result[], now: Result[], tol = { recall: 0.05, ttcFactor: 1.25 }) => now.flatMap((n) => { const b = base.find((x) => x.scenario === n.scenario && x.seed === n.seed); if (!b) return []; const d: string[] = []; if (n.recall < b.recall - tol.recall) d.push(`recall ${b.recall.toFixed(2)} -> ${n.recall.toFixed(2)}`); if (b.ttcMs !== undefined && (n.ttcMs === undefined || n.ttcMs > b.ttcMs * tol.ttcFactor)) d.push(`time to contain ${b.ttcMs} -> ${n.ttcMs ?? "never"}`); if (n.collateral > b.collateral) d.push(`collateral ${b.collateral} -> ${n.collateral}`); if (n.grade !== b.grade) d.push(`grade ${b.grade} -> ${n.grade}`); const rules = new Set([...Object.keys(b.flagsByRule), ...Object.keys(n.flagsByRule)]); const rc = [...rules].filter((r) => (b.flagsByRule[r] ?? 0) !== (n.flagsByRule[r] ?? 0)); return d.length ? [{ scenario: n.scenario, seed: n.seed, changes: d, rulesChanged: rc }] : []; });
/** Shadow-mode report: what a candidate ruleset would change versus the enforced one, without enforcing it. */
export const shadowReport = async (candidate: Rules, ids?: string[], seeds = [1]) => compare(await runSuite(ids, seeds), await runSuite(ids, seeds, { rules: candidate }));
export const report = (rs: Result[], lang: "en" | "pt" = "en") => { const w = lang === "pt" ? { t: "Relatório de exercícios", h: "cenário | grau | precisão | revocação | detecção (h) | contenção (h) | colateral" } : { t: "Drill report", h: "scenario | grade | precision | recall | detect (h) | contain (h) | collateral" }; return [`# ${w.t}`, "", w.h, ...rs.map((r) => [r.scenario, r.grade, r.precision.toFixed(2), r.recall.toFixed(2), r.ttdMs === undefined ? "-" : (r.ttdMs / H).toFixed(1), r.ttcMs === undefined ? "-" : (r.ttcMs / H).toFixed(1), r.collateral].join(" | "))].join("\n"); };
export { validate, explain, scaffold, lintDocs, type Issue } from "./authoring.ts";
export { Review, CHECKLIST, CHECKLIST_VERSION, quarantine, tierOf, type Waiver } from "./review.ts";
