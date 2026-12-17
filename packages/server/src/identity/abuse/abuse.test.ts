import { expect, test } from "bun:test";
import { newIdentity, verify } from "../../governance/index.ts";
import { AuditLog, verifyAudit } from "../audit.ts";
import { analyze, defaultRules, inForce, respond, risk, RULESET, type Ev, type Flag } from "./index.ts";

const H = 3_600_000, DAY = 24 * H, T0 = 100 * DAY, NOW = T0 + 30 * DAY;
const rules = (f: string) => (fl: Flag[]) => fl.filter((x) => x.rule === f);
const acc = (i: number, o: Partial<Extract<Ev, { t: "invite.accept" }>> = {}): Ev => ({ t: "invite.accept", at: T0 + i * 1000, invite: "inv" + i, sponsor: "S", invitee: "n" + i, net: "net" + (i % 7), fp: "fp" + i, ...o });
const crt = (i: number, o: Partial<Extract<Ev, { t: "invite.create" }>> = {}): Ev => ({ t: "invite.create", at: T0 + i * 60_000, sponsor: "S", invite: "inv" + i, ...o });
const run = (evs: Ev[], ctx = {}) => analyze(evs, defaultRules, NOW, ctx);
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

test("burst: fires on a crafted burst, silent on a benign pace and on a declared batch", () => {
  expect(rules("burst")(run(range(30).map((i) => crt(i)))).length).toBe(1);
  expect(rules("burst")(run(range(5).map((i) => crt(i * 10)))).length).toBe(0);
  const decl: Ev = { t: "batch.declare", at: T0 - DAY, sponsor: "S", batch: "lab", size: 40, approved: true, from: T0 - H, to: T0 + DAY };
  expect(rules("burst")(run([decl, ...range(30).map((i) => crt(i))])).length).toBe(0);
  expect(rules("burst")(run([{ ...decl, approved: false }, ...range(30).map((i) => crt(i))])).length).toBe(1); // unapproved declaration does not help
});

test("sybil cluster: fires on same-device low-activity invitees; silent for a declared lab behind one NAT and for a shared network with distinct devices", () => {
  const sy = range(12).map((i) => acc(i, { fp: "samebox", net: "n1" }));
  const f = rules("sybilCluster")(run(sy));
  expect(f.length).toBe(1); expect(f[0]!.severity).toBe(3);
  const lab = range(30).map((i) => acc(i, { net: "uni", fp: "pc" + i })); // 30 students, one NAT, distinct machines
  expect(rules("sybilCluster")(run(lab, { sharedNets: new Set(["uni"]) })).length).toBe(0);
  const decl: Ev = { t: "batch.declare", at: T0 - DAY, sponsor: "S", batch: "lab", size: 30, approved: true, from: T0 - H, to: T0 + DAY, net: "uni" };
  expect(rules("sybilCluster")(run([decl, ...range(30).map((i) => acc(i, { net: "uni", fp: "samepc" }))], { sharedNets: new Set(["uni"]) })).length).toBe(0);
  expect(rules("sybilCluster")(run([...sy, ...range(12).map((i) => ({ t: "active", at: T0 + i, node: "n" + i }) as Ev), ...range(12).map((i) => ({ t: "active", at: T0 + i + 1, node: "n" + i }) as Ev), ...range(12).map((i) => ({ t: "active", at: T0 + i + 2, node: "n" + i }) as Ev), ...range(12).map((i) => ({ t: "active", at: T0 + i + 3, node: "n" + i }) as Ev)])).length).toBe(0); // same box but actually working
});

test("rings, inside-tree credit, leaked codes, low conversion, queue flood, impersonation: fire and stay silent", () => {
  const ring = [acc(0, { sponsor: "a", invitee: "b" }), acc(1, { sponsor: "b", invitee: "c" }), acc(2, { sponsor: "c", invitee: "a" })];
  expect(rules("ring")(run(ring)).length).toBe(1);
  expect(rules("ring")(run([acc(0, { sponsor: "a", invitee: "b" }), acc(1, { sponsor: "a", invitee: "c" })])).length).toBe(0);
  const farm: Ev[] = range(20).map((i) => ({ t: "credit", at: T0 + i, node: "n1", from: "n2", kind: "relay" })), tree = [acc(1), acc(2)];
  expect(rules("insideTreeCredit")(run([...tree, ...farm])).length).toBe(1);
  expect(rules("insideTreeCredit")(run([...tree, ...farm.map((e, i) => ({ ...e, from: "outsider" + i }) as Ev)])).length).toBe(0);
  expect(rules("leaked")(run(range(4).map((i) => acc(i, { invite: "same", net: "net" + i })))).length).toBe(1);
  expect(rules("leaked")(run([acc(0), acc(1, { invite: "inv1" })])).length).toBe(0);
  expect(rules("leaked")(run(range(12).map((i) => ({ t: "invite.fail", at: T0 + i, invite: "guess", fp: "f" + i }) as Ev))).length).toBe(1);
  expect(rules("lowConversion")(run(range(30).map((i) => crt(i * 100)))).length).toBe(1);
  expect(rules("lowConversion")(run([...range(30).map((i) => crt(i * 100)), ...range(10).map((i) => acc(i))])).length).toBe(0);
  const q = (n: number, fp = "f") => range(n).map((i) => ({ t: "queue", at: NOW - i * 1000, fp }) as Ev);
  expect(rules("queueFlood")(run(q(12))).length).toBe(1);
  expect(rules("queueFlood")(run(range(12).flatMap((i) => q(1, "f" + i)))).length).toBe(0); // many people, one request each
  expect(rules("impersonation")(run(range(6).map((i) => crt(i, { sponsor: "s" + i, vouch: "I am the lab director, trust me" })))).length).toBe(1);
  expect(rules("impersonation")(run(range(6).map((i) => crt(i, { vouch: "colleague " + i })))).length).toBe(0);
});

test("probation evasion, griefing and targeted reports", () => {
  const same = range(4).map((i) => ({ t: "task", at: T0 + i, node: "n" + i, answer: "deadbeef", correct: true, ms: 9000 }) as Ev);
  expect(rules("probationEvasion")(run(same)).length).toBe(1);
  expect(rules("probationEvasion")(run(range(4).map((i) => ({ t: "task", at: T0 + i, node: "n" + i, answer: "a" + i, correct: true, ms: 9000 }) as Ev))).length).toBe(0);
  expect(rules("probationEvasion")(run(range(3).map((i) => ({ t: "task", at: T0 + i, node: "q", answer: "a" + i, correct: true, ms: 20 }) as Ev))).length).toBe(1);
  const grief = [...range(3).map((i) => acc(i)), ...range(3).map((i) => ({ t: "misbehave", at: T0 + i * 1000 + H, node: "n" + i }) as Ev)];
  const gf = run(grief), acts = rules("griefing")(gf);
  expect(acts.length).toBe(1); expect(acts[0]!.subject).toBe("S");
  expect(risk(gf).get("S")).toBeUndefined(); // griefing protects the sponsor: it adds no risk to them
  const rep = (n: number, by: (i: number) => string) => range(n).map((i) => ({ t: "report", at: T0 + i, by: by(i), against: "S" }) as Ev);
  expect(rules("targeted")(run(rep(8, () => "troll"))).length).toBe(1);
  expect(rules("targeted")(run(rep(8, (i) => "r" + i))).length).toBe(0); // many independent reporters: take it seriously
});

test("deterministic, versioned, shadow mode logs without enforcing; actions are signed, graduated, expire; the decision is reproducible", async () => {
  const evs = [...range(12).map((i) => acc(i, { fp: "samebox", net: "n1" })), ...range(30).map((i) => crt(i))];
  expect(JSON.stringify(run(evs))).toBe(JSON.stringify(run([...evs].reverse()))); // order independent
  const root = await newIdentity(), log = new AuditLog(), flags = run(evs), acts = await respond(flags, NOW, root, log);
  expect(acts.length).toBeGreaterThan(0);
  const a = acts.find((x) => x.subject === "S")!;
  expect(a.ruleset).toBe(RULESET);
  expect(["capacity", "verify", "contain", "escalate"]).toContain(a.level);
  expect(a.rules).toEqual(expect.arrayContaining(["burst"]));
  expect(await verify(root.publicKey, `jabuti-abuse|${a.id}|${a.subject}|${a.level}|${a.rules.join(",")}|${a.evidence.join(",")}|${a.expires}|${a.ruleset}`, a.sig!)).toBe(true);
  expect(a.evidence.length).toBeGreaterThan(0);
  expect(inForce(acts, NOW + 1).length).toBe(acts.length);
  expect(inForce(acts, NOW + 40 * DAY).length).toBe(0); // automatic de-escalation
  expect(verifyAudit(log.entries).ok).toBe(true);
  // reproducible: re-run on the same ledger and ruleset gives the same action
  expect((await respond(run(evs), NOW)).find((x) => x.subject === "S")!.id).toBe(a.id);
  // shadow: a new rule is evaluated and logged but never enforced
  const shadow = { ...defaultRules, burst: { ...defaultRules.burst!, shadow: true }, sybilCluster: { ...defaultRules.sybilCluster!, enabled: false } };
  const sl = new AuditLog(), sa = await respond(analyze(evs, shadow, NOW), NOW, root, sl);
  expect(sa.filter((x) => x.subject === "S" && x.level !== "protect").length).toBe(0);
  expect(sl.entries.some((e) => e.type === "abuse-shadow")).toBe(true);
});

// ---- labelled simulation: precision / recall / false-positive rate / time to detect ----
test("simulated labelled populations: Sybil mint is contained, lab with a declared batch is not flagged, slow-drip is caught within a bounded delay", async () => {
  const evs: Ev[] = [], truth = new Set(["attacker", "ringA", "ringB", "ringC"]), sponsors = ["honest1", "honest2", "lab"];
  for (let i = 0; i < 500; i++) evs.push({ t: "invite.accept", at: T0 + i * 1000, invite: "m" + i, sponsor: "attacker", invitee: "m" + i, net: "nA", fp: "farm" + (i % 3), });
  for (let i = 0; i < 6; i++) evs.push({ t: "invite.create", at: T0 + i * DAY, sponsor: "honest1", invite: "h" + i }, { t: "invite.accept", at: T0 + i * DAY + 1000, invite: "h" + i, sponsor: "honest1", invitee: "hn" + i, net: "net" + i, fp: "hfp" + i }, { t: "active", at: T0 + i * DAY + 5000, node: "hn" + i });
  evs.push({ t: "batch.declare", at: T0 - DAY, sponsor: "lab", batch: "term", size: 60, approved: true, from: T0 - H, to: T0 + 2 * DAY, net: "uni" });
  for (let i = 0; i < 60; i++) evs.push({ t: "invite.create", at: T0 + i * 1000, sponsor: "lab", invite: "l" + i, batch: "term" }, { t: "invite.accept", at: T0 + i * 1000 + 500, invite: "l" + i, sponsor: "lab", invitee: "ln" + i, net: "uni", fp: "lab" + i }, { t: "active", at: T0 + i * 1000 + 800, node: "ln" + i });
  evs.push({ t: "invite.accept", at: T0, invite: "r1", sponsor: "ringA", invitee: "ringB", net: "x", fp: "r1" }, { t: "invite.accept", at: T0, invite: "r2", sponsor: "ringB", invitee: "ringC", net: "y", fp: "r2" }, { t: "invite.accept", at: T0, invite: "r3", sponsor: "ringC", invitee: "ringA", net: "z", fp: "r3" });
  const flags = analyze(evs, defaultRules, NOW, { sharedNets: new Set(["uni"]) }), flagged = new Set(flags.filter((f) => !f.shadow).flatMap((f) => f.subject.split(/[>,]/)));
  const tp = [...flagged].filter((s) => truth.has(s)).length, fp = [...flagged].filter((s) => sponsors.includes(s) && !truth.has(s)).length;
  expect(truth.has("attacker") && flagged.has("attacker")).toBe(true);
  expect(["ringA", "ringB", "ringC"].every((r) => flagged.has(r))).toBe(true);
  expect(fp).toBe(0); // honest sponsors and the declared lab are not flagged
  expect(tp / truth.size).toBe(1); // recall on this labelled fixture
  expect(tp / flagged.size).toBe(1); // precision
  const acts = await respond(flags, NOW);
  expect(acts.find((a) => a.subject === "attacker")!.level).not.toBe("observe"); // contained or at least throttled before gaining relay/aggregator capability
  // slow drip: one invite a day from one box; detected by day 14 at the latest, bounded delay
  let detected = -1; const drip: Ev[] = [];
  for (let d = 0; d < 30 && detected < 0; d++) { drip.push({ t: "invite.accept", at: T0 + d * DAY, invite: "d" + d, sponsor: "slow", invitee: "dn" + d, net: "nS", fp: "same" }); if (analyze(drip, defaultRules, T0 + d * DAY).some((f) => f.rule === "sybilCluster" && f.subject === "slow")) detected = d; }
  expect(detected).toBeGreaterThanOrEqual(4);
  expect(detected).toBeLessThanOrEqual(5); // minSize 5 accepted invites with the same device signal and no activity
  // cost
  const t0 = performance.now(); analyze(evs, defaultRules, NOW); const ms = performance.now() - t0;
  expect(ms).toBeLessThan(1000);
});
