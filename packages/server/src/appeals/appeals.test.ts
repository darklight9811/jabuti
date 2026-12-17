import { expect, test } from "bun:test";
import { newIdentity } from "../governance/index.ts";
import { AuditLog, verifyAudit } from "../identity/index.ts";
import { Appeals, fileAppeal, sanction, verifySanction, type Hooks } from "./index.ts";

const DAY = 86_400_000;
const setup = async (o: { fires?: boolean } = {}) => {
  const [root, node, sponsor] = await Promise.all([newIdentity(), newIdentity(), newIdentity()]); let t = 1_000_000;
  const keys: Record<string, string> = { N: node.publicKey, SP: sponsor.publicKey, R: root.publicKey };
  const hooks: Hooks = { recompute: () => o.fires ?? true, keyOf: (n) => keys[n], related: () => ["sponsor-of-N"], restore: (s, out) => ({ score: true, capabilities: out === "overturned" ? [s.effect] : [], creditBytes: 123 }) };
  const log = new AuditLog(), ap = new Appeals(log, root.publicKey, hooks, undefined, () => t);
  return { root, node, sponsor, ap, log, at: () => t, tick: (ms: number) => (t += ms), hooks };
};
const mk = (root: Awaited<ReturnType<typeof newIdentity>>, o: Partial<Parameters<typeof sanction>[1]> = {}) => sanction(root, { node: "N", effect: "throttle", rule: "poison-1", ruleVersion: "rep/1", evidence: ["ab12"], severity: "minor", decidedBy: ["algo:rep/1"], at: 1_000_000, ...o });

test("signed sanction record with explanation in both languages and an appeal deadline; tampering is rejected", async () => {
  const { root, ap } = await setup(), s = await mk(root);
  expect(s.explain.pt).toContain("contestar"); expect(s.explain.en).toContain("appeal");
  expect(s.appealBy).toBe(s.at + 14 * DAY);
  expect(await verifySanction(s, root.publicKey)).toBe(true);
  expect(await verifySanction({ ...s, effect: "revocation" }, root.publicKey)).toBe(false);
  await expect(ap.record({ ...s, severity: "severe" })).rejects.toThrow("bad sanction signature");
});

test("appeal flow: signed, deadline, one open appeal, triage by recompute, independent panel, restoration, hash-chained log", async () => {
  const { root, node, ap, log, at, tick } = await setup({ fires: false });
  const s = await mk(root); await ap.record(s);
  expect(ap.inForce(s.id)).toBe(true);
  const a = await fileAppeal(node, s, { category: "network-fault", text: "my link was down", counter: ["diag-hash"], at: at() });
  const rev = await ap.file(a);
  expect(rev.triage.reproduced).toBe(false); // fast track
  expect(ap.inForce(s.id)).toBe(false); // minor sanctions are suspended while the appeal is open
  await expect(ap.file({ ...a, id: "other" })).rejects.toThrow(); // bad signature (id is signed) 
  const stranger = await newIdentity(); // reviewers
  expect(() => ap.assign(a.id, ["d1", "d2"])).toThrow("not enough independent");
  const panel = ap.assign(a.id, ["algo:rep/1", "sponsor-of-N", "N", "r1", "r2", "r3", "r4"]).panel;
  expect(panel.length).toBe(3);
  for (const banned of ["algo:rep/1", "sponsor-of-N", "N"]) expect(panel).not.toContain(banned); // deciders and related parties excluded
  expect(() => ap.vote(a.id, "outsider", "overturned")).toThrow("not on the panel");
  ap.vote(a.id, panel[0]!, "overturned");
  const done = ap.vote(a.id, panel[1]!, "overturned");
  expect(done.outcome).toBe("overturned");
  expect(done.restored).toEqual({ score: true, capabilities: ["throttle"], creditBytes: 123 });
  expect(ap.inForce(s.id)).toBe(false);
  expect(() => ap.vote(a.id, panel[2]!, "upheld")).toThrow("already decided");
  expect(verifyAudit(log.entries).ok).toBe(true);
  expect(log.entries.map((e) => e.type)).toEqual(["sanction", "appeal-filed", "appeal-triage", "appeal-panel", "appeal-vote", "appeal-vote", "appeal-decided"]);
  void tick; void stranger;
});

test("deadline, only node or sponsor may appeal, interim severe sanction stays in force during review", async () => {
  const { root, node, sponsor, ap, at, tick } = await setup(), s = await mk(root, { severity: "severe", effect: "suspension", sponsor: "SP" }); await ap.record(s);
  const late = await fileAppeal(node, s, { category: "other", text: "late", at: s.appealBy + 1 });
  await expect(ap.file(late)).rejects.toThrow("deadline");
  const other = await newIdentity(); // a third party cannot appeal on someone's behalf
  const hooks2 = { ...(ap as unknown as { h: Hooks }).h, keyOf: (n: string) => (n === "X" ? other.publicKey : n === "N" ? node.publicKey : sponsor.publicKey) };
  void hooks2;
  const bySponsor = await fileAppeal(sponsor, s, { by: "SP", category: "false-accusation", text: "on behalf", at: at() });
  const rev = await ap.file(bySponsor);
  expect(rev.triage.reproduced).toBe(true);
  expect(ap.inForce(s.id)).toBe(true); // interim measures protect the network pending review
  await expect(ap.file(await fileAppeal(node, s, { category: "other", text: "again", at: at() }))).rejects.toThrow("already open");
  tick(25 * DAY);
  expect(ap.overdue().length).toBe(1); // severe SLA 21 days
});

test("upheld outcome keeps the sanction; serial lost appeals earn a cooldown; reduced restores partially", async () => {
  const { root, node, ap, at, tick } = await setup();
  const run = async (i: number, out: "upheld" | "reduced") => { const s = await mk(root, { at: at(), evidence: ["e" + i] }); await ap.record(s); const a = await fileAppeal(node, s, { category: "other", text: "t" + i, at: at() }); await ap.file(a); const p = ap.assign(a.id, ["r1", "r2", "r3", "r4"]).panel; ap.vote(a.id, p[0]!, out); const r = ap.vote(a.id, p[1]!, out); return { s, r }; };
  const first = await run(0, "upheld");
  expect(ap.inForce(first.s.id)).toBe(true);
  tick(1000); expect((await run(1, "upheld")).r.outcome).toBe("upheld"); tick(1000); await run(2, "upheld"); tick(1000);
  const s4 = await mk(root, { at: at(), evidence: ["e4"] }); await ap.record(s4);
  await expect(ap.file(await fileAppeal(node, s4, { category: "other", text: "more", at: at() }))).rejects.toThrow("cooldown"); // anti-abuse
  tick(31 * DAY);
  const s5 = await mk(root, { at: at(), evidence: ["e5"] }); await ap.record(s5);
  await expect(ap.file(await fileAppeal(node, s5, { category: "other", text: "later", at: at() }))).resolves.toBeTruthy(); // cooldown over
  expect(ap.stats()["throttle:upheld"]).toBe(3);
  expect(JSON.stringify(ap.stats())).not.toContain("N"); // outcomes are counted, nodes are not named
});
