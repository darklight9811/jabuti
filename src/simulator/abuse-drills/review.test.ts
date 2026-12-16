import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { CATALOG, CHECKLIST, quarantine, Review, type Scenario } from "./index.ts";

const base = (): Scenario => ({ ...CATALOG.find((s) => s.id === "queue-flood")! });
const failing = (sc: Scenario) => new Review(sc, "author").auto().filter((r) => !r.pass).map((r) => r.id);

test("each automated item has a passing and a failing fixture", () => {
  const ok = new Review(base(), "a").auto(); expect(ok.every((r) => r.pass)).toBe(true);
  let n = 0;
  const fixtures: [string, Scenario][] = [
    ["A1", { ...base(), version: 2 as 1 }], ["A2", { ...base(), id: "Bad_ID" }], ["B2", { ...base(), build: () => ({ events: [{ t: "queue", at: n++, fp: "x" }] }) }], ["B3", { ...base(), build: () => { throw new Error("x"); } }],
    ["C1", { ...base(), labels: () => ({}) }], ["C2", { ...base(), build: () => ({ events: [{ t: "queue", at: 1, fp: "attacker-1" }] }) }], ["C3", { ...base(), twin: undefined }],
    ["D1", { ...base(), expect: { ...base().expect, containWithinMs: 90 * 86_400_000 } }], ["D2", { ...base(), expect: { ...base().expect, containWithinMs: undefined } }],
    ["D3", { ...CATALOG.find((s) => s.id === "benign-household")!, expect: { maxCollateral: 0 } }], ["F1", { ...base(), build: () => ({ events: [{ t: "invite.create", at: 1, sponsor: "123.456.789-09", invite: "i" }] }) }],
    ["G1", { ...base(), titlePt: undefined }], ["H1", { ...base(), covers: [] }],
  ];
  for (const [id, sc] of fixtures) expect(failing(sc)).toContain(id);
  expect(new Review(base(), "a", [...CATALOG, base()]).auto().find((r) => r.id === "B1")!.pass).toBe(false);
  expect(CHECKLIST.filter((c) => c.method === "auto").length).toBe(14);
  expect(CHECKLIST.every((c) => c.title.en && c.title.pt)).toBe(true);
});

test("workflow: no self-approval, manual items, waivers expire, four-eyes for tier 3", () => {
  let t = 0; const r = new Review(base(), "ana", CATALOG, () => t);
  expect(() => r.mark("E1", "ana", true)).toThrow("no self-approval");
  expect(() => r.signoff("bia")).toThrow("blockers remain"); // manual blockers still open
  r.mark("E1", "bia", true); r.mark("E2", "bia", true);
  expect(r.blockers()).toEqual([]);
  expect(() => r.signoff("ana")).toThrow("no self-approval");
  expect(r.signoff("bia")).toBe(true); expect(() => r.signoff("bia")).toThrow("already");
  // waiver of a blocker: reason required, author cannot waive, expires and is reported
  const bad = new Review({ ...base(), twin: undefined }, "ana", CATALOG, () => t); bad.mark("E1", "bia", true); bad.mark("E2", "bia", true);
  expect(bad.blockers()).toContain("C3");
  expect(() => bad.waive("C3", "ana", "because")).toThrow("author"); expect(() => bad.waive("C3", "bia", "  ")).toThrow("reason");
  bad.waive("C3", "bia", "twin arrives in the next PR", 7);
  expect(bad.blockers()).toEqual([]); expect(bad.report().waivers.length).toBe(1);
  t += 8 * 86_400_000; expect(bad.blockers()).toContain("C3"); expect(bad.report().waivers.length).toBe(0); // expired
  const t3 = new Review({ ...base(), id: "combined-chaos" }, "ana", [...CATALOG, { ...base(), id: "combined-chaos" }], () => t); t3.mark("E1", "bia", true); t3.mark("E2", "bia", true);
  expect(t3.signoff("bia")).toBe(false); expect(t3.signoff("cao")).toBe(true); // two reviewers
});

test("quarantine catches a flaky scenario and leaves stable ones alone", async () => {
  let n = 0;
  const flaky: Scenario = { ...base(), id: "flaky-one", build: (r, p) => ({ events: [...base().build(r, p).events, ...(n++ % 2 ? [{ t: "queue" as const, at: 0, fp: "extra" }] : [])] }) };
  const q = await quarantine([base(), flaky], [1], 2);
  expect(q.map((x) => x.id)).toEqual(["flaky-one"]); expect(q[0]!.why).toContain("flaky");
});

test("dry run: five or more catalog scenarios (benign and adaptive-style) pass the automated review, docs exist in both languages", () => {
  const picks = ["sybil-mint-500", "slow-drip", "vouching-ring", "queue-flood", "benign-lab-batch", "benign-household"].map((id) => CATALOG.find((s) => s.id === id)!);
  for (const sc of picks) expect(new Review(sc, "author").auto().filter((r) => !r.pass && r.sev === "blocker")).toEqual([]);
  const en = readFileSync("docs/drills/REVIEW.md", "utf8"), pt = readFileSync("docs/drills/REVIEW.pt-BR.md", "utf8");
  for (const c of CHECKLIST) { expect(en).toContain(`**${c.id}**`); expect(pt).toContain(`**${c.id}**`); }
  expect(en).toContain("1.0.0");
});
