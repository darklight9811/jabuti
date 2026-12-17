import { expect, test } from "bun:test";
import { newIdentity } from "../governance/index.ts";
import { AuditLog, nodeIdOf, verifyAudit } from "../identity/index.ts";
import { rng } from "../tensor/index.ts";
import { Abuse, admit, CreditLedger, defaultSettings, FairQueue, monthlyCostUsd, Reputation, selectRelays, signReceipt, type Receipt } from "./index.ts";

const mk = async () => { const id = await newIdentity(); return { id, node: nodeIdOf(id.publicKey) }; };

test("credit needs both endpoints' signatures with matching counts; inflation, replay, self-dealing and sponsor farms are refused", async () => {
  const [A, B, R, S] = await Promise.all([mk(), mk(), mk(), mk()]), keys = new Map([A, B, R, S].map((x) => [x.node, x.id.publicKey]));
  const sponsors = new Map([[R.node, "farm"], [S.node, "farm"]]);
  const ledger = new CreditLedger({ keyOf: (n) => keys.get(n), sponsorOf: (n) => sponsors.get(n), sponsorCap: 1500 });
  const r: Receipt = { circuit: "c1", relay: R.node, a: A.node, b: B.node, from: 0, to: 60, bytes: 1000 };
  const sa = await signReceipt(A.id, r), sb = await signReceipt(B.id, r);
  expect(await ledger.redeem(r, sa, r, sb)).toBe(1000);
  expect(ledger.accounts.get(R.node)!.earned).toBe(1000);
  expect(ledger.accounts.get(A.node)!.used).toBe(500);
  await expect(ledger.redeem(r, sa, r, sb)).rejects.toThrow("already redeemed");
  // relay inflates: it cannot sign for the endpoints; endpoints disagreeing about the count are rejected
  const big = { ...r, circuit: "c2", bytes: 900_000 }, honest = { ...r, circuit: "c2", bytes: 1000 };
  await expect(ledger.redeem(big, await signReceipt(A.id, big), honest, await signReceipt(B.id, honest))).rejects.toThrow("disagree");
  await expect(ledger.redeem({ ...r, circuit: "c3" }, sa, { ...r, circuit: "c3" }, sb)).rejects.toThrow("bad endpoint signature"); // signatures were for another circuit
  const self = { ...r, circuit: "c4", relay: A.node };
  await expect(ledger.redeem(self, await signReceipt(A.id, self), self, await signReceipt(B.id, self))).rejects.toThrow("different nodes");
  const farm = { ...r, circuit: "c5", relay: S.node, bytes: 1000 };
  await expect(ledger.redeem(farm, await signReceipt(A.id, farm), farm, await signReceipt(B.id, farm))).rejects.toThrow("sponsor tree credit cap"); // R and S share a sponsor: 1000 + 1000 > 1500
  expect(verifyAudit(ledger.log.entries).ok).toBe(true);
  expect(ledger.log.entries.some((e) => e.type === "receipt-rejected")).toBe(true);
  const standing = ledger.standing(A.node, false);
  expect(standing.ok).toBe(true); // a node that cannot relay gets a fair-use allowance
  const hook: number[] = [];
  const l2 = new CreditLedger({ keyOf: (n) => keys.get(n), hook: (e) => hook.push(e.bytes) });
  await l2.redeem(r, sa, r, sb);
  expect(hook).toEqual([1000]); // pluggable accounting
});

test("admission control returns clear codes: scope, hours, cap, busy, throttled, subtree quota, suspended", () => {
  const st = (o: object = {}) => ({ circuits: 0, monthBytes: 0, byTree: new Map<string, number>(), hourUtc: 12, suspended: new Set<string>(), throttled: new Set<string>(), ...o });
  const req = { from: "a", to: "b", fromTree: "t1", inSubtree: (n: string) => n !== "z" };
  expect(admit(defaultSettings, req, st())).toBeNull();
  expect(admit({ ...defaultSettings, scope: "subtree" }, { ...req, to: "z" }, st())).toMatchObject({ code: 403 });
  expect(admit({ ...defaultSettings, hours: [20, 24] }, req, st())).toMatchObject({ code: 503 });
  expect(admit(defaultSettings, req, st({ monthBytes: 300e9 }))).toMatchObject({ code: 507 });
  expect(admit(defaultSettings, req, st({ circuits: 32 }))).toMatchObject({ code: 429, why: "relay busy" });
  expect(admit(defaultSettings, req, st({ throttled: new Set(["a"]) }))).toMatchObject({ code: 429 });
  expect(admit(defaultSettings, req, st({ suspended: new Set(["b"]) }))).toMatchObject({ code: 403 });
  expect(admit(defaultSettings, req, st({ circuits: 8, byTree: new Map([["t1", 6]]) }))).toMatchObject({ why: "subtree quota on this relay" }); // one subtree holds 75% of the relay
  expect(admit(defaultSettings, req, st({ circuits: 8, byTree: new Map([["t2", 6]]) }))).toBeNull();
});

test("selection is weighted-random: spreads load, avoids bad reputation, prefers independent trees", () => {
  const r = rng(1), cands = [
    { id: "good1", mbps: 50, rttMs: 20, reputation: 0.9, load: 0.1, tree: "x" }, { id: "good2", mbps: 40, rttMs: 30, reputation: 0.9, load: 0.2, tree: "y" },
    { id: "meh", mbps: 20, rttMs: 80, reputation: 0.5, load: 0.5, tree: "x" }, { id: "bad", mbps: 100, rttMs: 10, reputation: 0, load: 0, tree: "z" }, { id: "busy", mbps: 50, rttMs: 20, reputation: 0.9, load: 0.99, tree: "w" },
  ];
  const first = new Map<string, number>();
  for (let i = 0; i < 2000; i++) { const p = selectRelays(cands, 1, r)[0]!.id; first.set(p, (first.get(p) ?? 0) + 1); }
  expect(first.get("bad") ?? 0).toBe(0); // zero reputation: never
  expect(first.get("good1")!).toBeGreaterThan(first.get("meh")!); // better is likelier...
  expect(first.get("good2")!).toBeGreaterThan(100); // ...but not winner-take-all (no hot spot)
  expect(first.get("busy")!).toBeLessThan(first.get("good1")! / 3); // saturated relays are avoided
  const two = selectRelays(cands, 2, rng(2));
  expect(new Set(two.map((x) => x.tree)).size).toBe(2); // independent paths for critical traffic
});

test("fair queue: control before bulk, per-circuit cap, bulk refused when a direct path exists", () => {
  const q = new FairQueue(1000);
  expect(() => q.push("c1", "bulk", 100, true)).toThrow("direct or seeder");
  for (let i = 0; i < 6; i++) q.push("hog", "delta", 400);
  q.push("small", "delta", 400); q.push("c", "control", 100); q.push("c", "bulk", 500);
  const sent = q.round(2000);
  expect(sent[0]!.cls).toBe("control");
  const hog = sent.filter((s) => s.circuit === "hog").reduce((a, s) => a + s.bytes, 0);
  expect(hog).toBeLessThanOrEqual(1200); // per-circuit cap per class per round: one circuit cannot take the whole round
  expect(sent.some((s) => s.circuit === "small")).toBe(true); // others still get served
  expect(q.pending()).toBeGreaterThan(0);
});

test("canary probes move reputation; abuse reports escalate, cool down, can be appealed, and leave an intact audit trail", () => {
  const rep = new Reputation();
  for (let i = 0; i < 6; i++) rep.probe("liar", { ok: false, ms: 1, tampered: true });
  for (let i = 0; i < 6; i++) rep.probe("honest", { ok: true, ms: 80 });
  expect(rep.get("liar")).toBeLessThan(0.2);
  expect(rep.get("honest")).toBeGreaterThan(0.8);
  expect(rep.get("new")).toBe(0.5); // warm-up
  let t = 0;
  const log = new AuditLog(), ab = new Abuse(log, () => t);
  expect(ab.report("r1", "x", "hogging")).toBe("none");
  expect(ab.report("r2", "x", "hogging")).toBe("throttle");
  expect(ab.throttled.has("x")).toBe(true);
  t += 3_600_001; ab.tick();
  expect(ab.throttled.has("x")).toBe(false); // automatic cool-down
  ab.report("r3", "x", "flood");
  expect(ab.report("r4", "x", "flood")).toBe("suspend");
  expect(ab.suspended.has("x")).toBe(true);
  ab.appeal("x", "root"); // false positive
  expect(ab.suspended.has("x")).toBe(false);
  expect(ab.report("r5", "x", "again")).toBe("none"); // strikes were cleared
  expect(verifyAudit(log.entries).ok).toBe(true);
  expect(log.entries.some((e) => e.type === "appeal-granted")).toBe(true);
  expect(monthlyCostUsd(2000)).toBeGreaterThan(monthlyCostUsd(500)); // volunteers can see what a cap costs
});
