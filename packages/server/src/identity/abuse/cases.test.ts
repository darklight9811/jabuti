import { expect, test } from "bun:test";
import { newIdentity } from "../../governance/index.ts";
import { AuditLog, verifyAudit } from "../audit.ts";
import { Cases, GUIDELINE, render, SLA, TEMPLATES, type Person } from "./cases.ts";
import type { Flag } from "./index.ts";

const flag = (rule: string, subject = "S", sev: 1 | 2 | 3 = 3): Flag => ({ rule, subject, kind: "cluster", severity: sev, confidence: 0.9, evidence: ["ev-" + rule], shadow: false, at: 0, note: "" });
const P = (id: string, role: Person["role"], related: string[] = []): Person => ({ id, role, related });
const setup = () => { let t = 1_000_000; const log = new AuditLog(), cs = new Cases(log, () => t); return { cs, log, tick: (ms: number) => (t += ms) }; };

test("case from a #61 flag, one open case per subject, severity mapping, SLA breaches surface", () => {
  const { cs, tick } = setup(), c = cs.open([flag("sybilCluster")]);
  expect(c.sev).toBe("S3"); expect(cs.open([flag("burst", "S", 2)]).id).toBe(c.id); expect(cs.items.size).toBe(1);
  expect(c.evidence).toEqual(expect.arrayContaining(["ev-sybilCluster", "ev-burst"]));
  expect(cs.breaches()).toEqual([]);
  tick(SLA.S3.ack + 1);
  expect(cs.breaches().map((b) => b.phase)).toEqual(["ack"]);
  tick(SLA.S3.contain);
  expect(cs.breaches().map((b) => b.phase)).toEqual(["ack", "contain"]);
  cs.take(c.id, P("r1", "responder"));
  expect(cs.breaches().map((b) => b.phase)).toEqual(["contain"]); // acknowledged: ack timer satisfied
});

test("conflicted users cannot own or review; reviewers do not own; four-eyes by guideline; action ceilings; decisions are signed and tied to evidence", async () => {
  const { cs, log } = setup(), c = cs.open([flag("sybilCluster")]);
  expect(() => cs.take(c.id, P("friend", "responder", ["S"]))).toThrow("conflict");
  expect(() => cs.take(c.id, P("rev", "reviewer"))).toThrow("do not own");
  const owner = P("own", "responder"); cs.take(c.id, owner); cs.contain(c.id, owner);
  const [k1, k2, k3] = await Promise.all([newIdentity(), newIdentity(), newIdentity()]);
  const a1 = { person: P("a1", "reviewer"), key: k1 }, a2 = { person: P("a2", "root"), key: k2 }, self = { person: owner, key: k3 }, conflicted = { person: P("a3", "reviewer", ["S"]), key: k3 };
  await expect(cs.decide(c.id, owner, "contain", [a1])).rejects.toThrow("needs 2 independent");
  await expect(cs.decide(c.id, owner, "contain", [a1, self, conflicted])).rejects.toThrow("needs 2"); // self-approval and conflicted approvers do not count
  await expect(cs.decide(c.id, owner, "escalate", [a1, a2])).rejects.toThrow("at most"); // beyond the guideline: needs quorum
  await cs.decide(c.id, owner, "contain", [a1, a2]);
  expect(c.state).toBe("decided");
  expect(await Cases.verifyDecision(c, k1.publicKey)).toBe(true);
  expect(await Cases.verifyDecision({ ...c, evidence: ["tampered"] }, k1.publicKey)).toBe(false);
  expect(log.entries.some((e) => e.type === "case-decision")).toBe(true);
  expect(() => cs.close(c.id, owner, "")).toThrow("review"); cs.close(c.id, owner, "lessons: add rule X");
  expect(verifyAudit(log.entries).ok).toBe(true);
  expect(Object.keys(GUIDELINE)).toContain("sybilCluster");
});

test("safe mode is S4 only, needs two roots, auto-expires; signal access is time-limited and logged", () => {
  const { cs, log, tick } = setup(), c = cs.open([flag("burst", "NET", 3)]); c.sev = "S4";
  expect(() => cs.safeMode(c.id, [P("r1", "root")])).toThrow("two roots");
  expect(() => cs.safeMode(cs.open([flag("burst", "OTHER", 1)]).id, [P("r1", "root"), P("r2", "root")])).toThrow("S4 only");
  cs.safeMode(c.id, [P("r1", "root"), P("r2", "root")]); expect(cs.inSafeMode()).toBe(true);
  tick(5 * 3_600_000); expect(cs.inSafeMode()).toBe(false); // exits cleanly by itself
  const g = cs.grantSignals(P("an", "responder"), c.id, 30);
  expect(cs.canSeeSignals("an", c.id)).toBe(true); expect(cs.canSeeSignals("other", c.id)).toBe(false);
  tick(31 * 60_000); expect(cs.canSeeSignals("an", c.id)).toBe(false);
  expect(log.entries.some((e) => e.type === "signal-access")).toBe(true); void g;
  expect(() => cs.grantSignals(P("fr", "responder", ["NET"]), c.id)).toThrow("conflict");
});

test("templates exist in both languages with the same placeholders and render", () => {
  for (const [k, v] of Object.entries(TEMPLATES)) { const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(); expect(ph(v.en)).toBe(ph(v.pt)); expect(v.en).not.toBe(v.pt); void k; }
  expect(render("notice", "pt", { what: "um pico de convites", change: "reduzida", until: "2026-02-01" })).toContain("um pico de convites");
  expect(render("closure", "en", { id: "x" })).toContain("{what}"); // missing values stay visible, never silently blank
});
