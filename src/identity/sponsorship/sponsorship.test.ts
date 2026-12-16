import { expect, test } from "bun:test";
import { newIdentity } from "../../governance/index.ts";
import { AuditLog } from "../audit.ts";
import { accept, active, admissionSplit, capacity, commitmentText, defaultSponsorPolicy as P, effectiveCeiling, end, exposed, propose, reparentOnRevoke, sharedRisk, sponsorBonus, sponsorCycles, type Health, type Incident } from "./index.ts";

const DAY = 86_400_000;
const setup = async () => { const [a, b] = await Promise.all([newIdentity(), newIdentity()]), keys: Record<string, string> = { A: a.publicKey, B: b.publicKey }; return { a, b, keys, keyOf: (n: string) => keys[n] }; };

test("a sponsorship needs the invitee's acceptance, survives key rotation, and tampering breaks it", async () => {
  const { a, b, keyOf, keys } = await setup(), s = await propose(a, { sponsor: "A", invitee: "B", role: "receiver", ceiling: 5, scope: ["compute"] }, "contributor", 50);
  expect(await active(s, keyOf)).toBe(false); // not accepted yet
  const acc = await accept(b, s);
  expect(await active(acc, keyOf)).toBe(true);
  expect(await active({ ...acc, ceiling: 9 }, keyOf)).toBe(false); // the ceiling was signed
  expect(await active({ ...acc, vouch: "changed note" }, keyOf)).toBe(true); // the vouch is context, not commitment
  expect(await active(acc, keyOf, acc.expires + 1)).toBe(false); // expiry
  const nb = await newIdentity(); keys.B = nb.publicKey; // B rotated its key: the registry now returns the new one for the same node id
  expect(await active(acc, keyOf)).toBe(false); // old signature belongs to the old key: the registry's verifyPast covers history; a fresh acceptance with the new key is enough
  expect(await active(await accept(nb, s), keyOf)).toBe(true);
});

test("role, scope and ceiling rules: no escalation through a chain, no self-sponsoring", async () => {
  const { a } = await setup(), o = { sponsor: "A", invitee: "B", role: "receiver", ceiling: 5, scope: ["compute"] as ("compute")[] };
  await expect(propose(a, { ...o, invitee: "A" }, "contributor", 50)).rejects.toThrow("self-sponsoring");
  await expect(propose(a, { ...o, role: "contributor" }, "contributor", 50)).rejects.toThrow("may not sponsor");
  await expect(propose(a, { ...o, role: "root" }, "root", 100)).rejects.toThrow("may not sponsor"); // roots are added by quorum, not by sponsorship
  await expect(propose(a, { ...o, scope: ["relay"] }, "contributor", 50)).rejects.toThrow("scope not allowed");
  await expect(propose(a, { ...o, ceiling: 50 }, "contributor", 50)).rejects.toThrow("ceiling");
  await expect(propose(a, { ...o, ceiling: 8 }, "root", 100)).resolves.toBeTruthy();
  await expect(propose(a, { ...o, role: "receiver", ceiling: 11 }, "root", 100)).rejects.toThrow("within the granted role"); // receiver is level 10
  await expect(propose(a, { ...o, role: "contributor", scope: ["relay"], ceiling: 50 }, "root", 100)).resolves.toBeTruthy(); // roots may hand out relay scope
});

test("probation caps the ceiling and vouching cannot lift it", async () => {
  const { a } = await setup(), s = await propose(a, { sponsor: "A", invitee: "B", role: "contributor", ceiling: 50, scope: ["compute"], vouch: "my colleague, I swear" }, "root", 100);
  expect(effectiveCeiling(s, { probation: true })).toBe(P.probationCeiling);
  expect(effectiveCeiling(s, { probation: false })).toBe(50);
});

test("capacity formula: newcomers get few invites, healthy invitees grow it, sanctioned ones shrink it; open-queue share is reserved", () => {
  const c = (o: Partial<Parameters<typeof capacity>[0]> = {}) => capacity({ role: "contributor", conductLo: 0.7, ageDays: 60, invitees: [], usedThisWindow: 0, ...o });
  expect(capacity({ role: "contributor", conductLo: 0.2, ageDays: 1, invitees: [], usedThisWindow: 0 }).total).toBe(0); // new identity, no standing
  expect(c().total).toBe(2);
  const grown = c({ invitees: Array(8).fill("active") as Health[] });
  expect(grown.total).toBeGreaterThan(c().total);
  expect(c({ invitees: ["sanctioned", "sanctioned", "flagged"] }).total).toBe(0); // capacity shrinks while recent invitees are sanctioned
  expect(c({ usedThisWindow: 2 }).remaining).toBe(0);
  expect(capacity({ role: "root", conductLo: 1, ageDays: 999, invitees: Array(200).fill("active") as Health[], usedThisWindow: 0 }).total).toBeLessThanOrEqual(P.capacity.max);
  expect(admissionSplit(100)).toEqual({ open: 20, sponsored: 80 });
  expect(grown.inputs.healthyInvitees).toBe(8);
});

test("shared risk: bounded, decays by generation, capped per incident and per window, never above the invitee's loss, diligence reduces it", () => {
  const inc: Incident = { id: "i", invitee: "c", severity: 1, inviteeLoss: 0.5, at: 0, chain: ["s1", "s2", "s3"] };
  const r = sharedRisk(inc, {});
  expect(r.map((x) => x.sponsor)).toEqual(["s1", "s2"]); // generation 3 pays nothing
  expect(r[0]!.penalty).toBe(0.1); // 0.5*0.25 = 0.125 -> per-incident cap 0.1
  expect(r[1]!.penalty).toBe(0.05); // 0.5*0.10, decays by generation
  expect(r[0]!.penalty).toBeLessThanOrEqual(inc.inviteeLoss);
  expect(sharedRisk({ ...inc, inviteeLoss: 0.04 }, {})[0]!.penalty).toBeLessThanOrEqual(0.04); // never more than the invitee lost
  expect(sharedRisk(inc, { s1: 0.15 })[0]!.penalty).toBe(0.05); // window cap 0.2: only 0.05 left
  expect(sharedRisk(inc, { s1: 0.2 }).find((x) => x.sponsor === "s1")).toBeUndefined();
  const full = sharedRisk({ ...inc, inviteeLoss: 0.2 }, {})[0]!.penalty;
  expect(sharedRisk({ ...inc, inviteeLoss: 0.2, diligence: { sponsorFlagged: true } }, {})[0]!.penalty).toBeLessThan(full);
  expect(sharedRisk({ ...inc, inviteeLoss: 0.2, diligence: { priorGoodDays: 200 } }, {})[0]!.penalty).toBeLessThan(full); // isolated incident after a long good record
  expect(sharedRisk({ ...inc, severity: 0.2, inviteeLoss: 0.2 }, {})[0]!.penalty).toBeLessThan(full);
});

test("lifecycle: leaving/orphaning ends exposure after cooling; revoked sponsor's invitees keep standing", async () => {
  const { a } = await setup(), s = await propose(a, { sponsor: "A", invitee: "B", role: "receiver", ceiling: 5, scope: ["compute"], now: 0 }, "contributor", 50), log = new AuditLog();
  expect(exposed(s, 10 * DAY)).toBe(true);
  end(s, "released", 20 * DAY, log);
  expect(exposed(s, 25 * DAY)).toBe(true); // inside the cooling period
  expect(exposed(s, 40 * DAY)).toBe(false);
  expect(exposed(s, 15 * DAY)).toBe(true); // an incident from before the release still counts
  expect(log.entries.at(-1)!.type).toBe("sponsorship-ended");
  expect(reparentOnRevoke([{ node: "x", standing: 0.8 }], "root1", true)).toEqual([{ node: "x", parent: "root1", standing: 0.8, shortProbationDays: 7 }]);
  expect(reparentOnRevoke([{ node: "x", standing: 0.8 }], "root1", false)[0]!.shortProbationDays).toBe(0);
});

test("commitment text exists in both languages and states the bound", () => {
  const s = { role: "receiver", ceiling: 5, scope: ["compute" as const], at: 0, expires: 90 * DAY };
  expect(commitmentText(s, P, "en")).toContain("LIMITED");
  expect(commitmentText(s, P, "pt")).toContain("LIMITADA");
  expect(commitmentText(s, P, "pt")).toContain("25% / 10% / 0%");
});

test("collusion guards: cyclic vouching found, inside-tree credit ignored, bonus capped", () => {
  expect(sponsorCycles([{ sponsor: "a", invitee: "b" }, { sponsor: "b", invitee: "c" }, { sponsor: "c", invitee: "a" }, { sponsor: "x", invitee: "y" }]).length).toBe(1);
  expect(sponsorCycles([{ sponsor: "a", invitee: "b" }, { sponsor: "a", invitee: "c" }])).toEqual([]);
  expect(sponsorBonus([{ milestones: 3, insideTreeShare: 0.9 }, { milestones: 2, insideTreeShare: 0.1 }])).toBe(2);
  expect(sponsorBonus(Array(100).fill({ milestones: 5, insideTreeShare: 0 }))).toBe(P.creditCap);
});

// ---- simulator-style scenarios ----
test("simulated: mass minting, griefing, collusive rings, honest growth", () => {
  // (a) an attacker with a fresh sponsor identity can invite nobody; one with age but sanctioned invitees loses capacity
  expect(capacity({ role: "contributor", conductLo: 0.5, ageDays: 3, invitees: [], usedThisWindow: 0 }).total).toBeLessThanOrEqual(1);
  let sanctioned: Health[] = [], total = 0;
  for (let w = 0; w < 6; w++) { const c = capacity({ role: "contributor", conductLo: 0.7, ageDays: 60, invitees: sanctioned, usedThisWindow: 0 }); total += c.total; sanctioned = [...sanctioned, ...Array(c.total).fill("sanctioned")]; }
  expect(total).toBeLessThanOrEqual(2); // the first window's invites are all it ever gets
  // (b) a malicious invitee commits a verified incident every day for a year: the sponsor's penalty per 30-day window never exceeds the cap
  const spentByWindow = new Map<number, number>();
  for (let day = 0; day < 365; day++) { const w = Math.floor(day / 30), r = sharedRisk({ id: "g" + day, invitee: "bad", severity: 1, inviteeLoss: 1, at: day * DAY, chain: ["honest"] }, { honest: spentByWindow.get(w) ?? 0 }); spentByWindow.set(w, (spentByWindow.get(w) ?? 0) + (r[0]?.penalty ?? 0)); }
  for (const v of spentByWindow.values()) expect(v).toBeLessThanOrEqual(P.risk.perWindowCap + 1e-9);
  // (c) ring farming: no credit
  expect(sponsorBonus(Array(10).fill({ milestones: 5, insideTreeShare: 0.95 }))).toBe(0);
  // (e) honest sponsors grow capacity as invitees prove healthy
  const caps = [0, 4, 8, 12].map((n) => capacity({ role: "contributor", conductLo: 0.8, ageDays: 90, invitees: Array(n).fill("active") as Health[], usedThisWindow: 0 }).total);
  expect(caps[3]!).toBeGreaterThan(caps[0]!);
  expect([...caps].sort((x, y) => x - y)).toEqual(caps);
  // fairness: a newcomer with no connections still has the reserved open queue
  expect(admissionSplit(10).open).toBeGreaterThanOrEqual(1);
});
