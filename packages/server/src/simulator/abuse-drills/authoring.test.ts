import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { CATALOG, explain, lintDocs, scaffold, validate, type Scenario } from "./index.ts";

test("the whole catalog validates with no errors", () => {
  for (const sc of CATALOG) expect(validate(sc).filter((i) => i.level === "error")).toEqual([]);
});

const base = (): Scenario => ({ ...CATALOG.find((s) => s.id === "queue-flood")! });
const ids = (sc: Scenario, cat: Scenario[] = CATALOG) => validate(sc, cat).map((i) => i.id);
test("validate catches seeded mistakes", () => {
  let n = 0;
  expect(ids({ ...base(), build: (r, p) => ({ events: [{ t: "queue", at: n++, fp: "x" }] }) })).toContain("B2"); // non-deterministic
  expect(ids({ ...base(), labels: () => ({}) })).toContain("C1"); // missing labels
  expect(ids({ ...base(), labels: () => ({ h0: "honest" }) })).toContain("C1"); // attack without attacker
  expect(ids({ ...base(), build: () => ({ events: [{ t: "queue", at: 1, fp: "attacker-box" }] }) })).toContain("C2"); // label leakage
  expect(ids({ ...base(), build: () => ({ events: [{ t: "invite.create", at: 1, sponsor: "ana@example.com", invite: "i" }] }) })).toContain("F1"); // personal data
  expect(ids({ ...base(), twin: undefined })).toContain("C3"); // no benign pair
  expect(ids({ ...base(), twin: "queue-flood" })).toContain("C3"); // twin is not benign
  expect(ids({ ...base(), expect: { ...base().expect, containWithinMs: 60 * 86_400_000 } })).toContain("D1"); // loose threshold
  expect(ids({ ...base(), expect: { ...base().expect, containWithinMs: undefined } })).toContain("D2");
  expect(ids({ ...base(), titlePt: undefined })).toContain("G1"); // missing PT
  expect(ids(base(), [...CATALOG, base()])).toContain("B1"); // duplicate
  expect(ids({ ...base(), id: "Bad_ID" })).toContain("A2");
  expect(ids({ ...base(), version: 2 as 1 })).toContain("A1"); // schema version mismatch: migrate
  expect(ids({ ...base(), build: () => { throw new Error("boom"); } })).toContain("B3");
});

test("scaffold output has the right shape and explain states what a scenario asserts", () => {
  const s = scaffold("burst-one-box", "attack"); expect(s).toContain('id: "burst-one-box"'); expect(s).toContain("TODO"); expect(s).toContain("twin:");
  expect(scaffold("x", "benign")).not.toContain("twin:");
  const e = explain(CATALOG.find((x) => x.id === "sybil-mint-500")!);
  expect(e).toContain("asserts: rules sybilCluster fire"); expect(e).toContain("benign twin: benign-school-hour"); expect(e).toContain("known gaps");
});

test("guide exists in EN and PT with the same sections; the worked example in the guide is the scaffold's real output", () => {
  const en = readFileSync("docs/drills/AUTHORING.md", "utf8"), pt = readFileSync("docs/drills/AUTHORING.pt-BR.md", "utf8");
  expect(lintDocs(en, pt)).toMatchObject({ ok: true }); expect(lintDocs(en, pt.replace("## 3.", "## 9."))).toMatchObject({ ok: false });
  expect(en).toContain(scaffold("burst-one-box", "attack").split("\n")[1]!.slice(0, 40)); // doc quotes the scaffold: breaks when the format changes without the guide
  expect(en).toContain(`schema version ${1}`);
});
