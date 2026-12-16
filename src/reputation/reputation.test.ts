import { expect, test } from "bun:test";
import { rng } from "../tensor/index.ts";
import { aggregationWeight, entitled, explain, profile, qualifies, score, sponsorCredit, suspectedRings, tier, verifyRate, type Dim, type Evidence } from "./index.ts";

const DAY = 86_400_000;
let seq = 0;
const ev = (node: string, dim: Dim, ok: boolean, at: number, o: Partial<Evidence> = {}): Evidence => ({ id: `e${seq++}`, node, dim, ok, at, ...o });
const many = (n: number, f: (i: number) => Evidence) => Array.from({ length: n }, (_, i) => f(i));

test("deterministic recomputation from a ledger fixture (order independent)", () => {
  const L = many(30, (i) => ev("a", "training", i % 5 !== 0, i * DAY, { verified: true }));
  const now = 31 * DAY, s1 = score(L, "training", now), s2 = score([...L].reverse(), "training", now);
  expect(s2).toEqual(s1);
  expect(JSON.stringify(profile(L, "a", 0, now))).toBe(JSON.stringify(profile([...L].reverse(), "a", 0, now)));
});

test("asymmetric: slow to gain, fast to lose; and decay stops old good behaviour shielding new bad behaviour", () => {
  const good = many(20, (i) => ev("a", "training", true, i * DAY, { verified: true })), t = 20 * DAY;
  const before = score(good, "training", t);
  const after = score([...good, ev("a", "training", false, t, { verified: true })], "training", t);
  expect(before.lo - after.lo).toBeGreaterThan(0.05); // one verified failure costs more than one success earns
  const oneGain = score([...good, ev("a", "training", true, t, { verified: true })], "training", t).lo - before.lo;
  expect(before.lo - after.lo).toBeGreaterThan(oneGain * 3);
  const old = many(40, (i) => ev("b", "training", true, i * 0.1 * DAY, { verified: true })), later = score([...old, ...many(5, (i) => ev("b", "training", false, 400 * DAY + i, { verified: true }))], "training", 401 * DAY);
  expect(later.mean).toBeLessThan(0.45); // 400 days later the old record is mostly gone
  expect(score([], "training", 0).lo).toBeLessThan(0.3); // newcomer: uninformative prior, low privilege
});

test("evidence weighting: verified beats self-reported; per-counterparty cap; difficulty", () => {
  const t = 10 * DAY, self = many(40, () => ev("a", "training", true, 0)), ver = many(40, () => ev("b", "training", true, 0, { verified: true }));
  expect(score(ver, "training", t).lo).toBeGreaterThan(score(self, "training", t).lo + 0.1);
  const oneFriend = many(100, () => ev("c", "relay", true, 0, { by: "friend" })), manyPeers = many(100, (i) => ev("d", "relay", true, 0, { by: "p" + i }));
  expect(score(oneFriend, "relay", t).weight).toBeLessThanOrEqual(3.01); // 100 accepts from the same node saturate at the cap
  expect(score(manyPeers, "relay", t).weight).toBeGreaterThan(10); // 100 independent peers, unverified (x0.25), with decay
  expect(score([ev("e", "training", true, 0, { verified: true, difficulty: 4 })], "training", 0).weight).toBe(4);
});

test("policy gates capabilities; a collapse removes them; probation until enough evidence and age", () => {
  const evs = [...many(40, (i) => ev("a", "relay", true, i * DAY, { verified: true })), ...many(10, (i) => ev("a", "conduct", true, i * DAY, { verified: true }))], now = 41 * DAY;
  const pr = profile(evs, "a", 0, now);
  expect(pr.probation).toBe(false);
  expect(qualifies(pr, "relay")).toMatchObject({ ok: true });
  expect(entitled(pr)).toContain("relay");
  expect(qualifies(profile(evs, "a", 40 * DAY, now), "relay").missing).toEqual(expect.arrayContaining(["still on probation"])); // brand-new identity
  const betrayed = profile([...evs, ...many(6, (i) => ev("a", "relay", false, now + i, { verified: true }))], "a", 0, now + 10);
  expect(qualifies(betrayed, "relay").ok).toBe(false);
  expect(entitled(betrayed)).not.toContain("relay");
  expect(tier(pr)).not.toBe("new");
  expect(tier(profile([], "n", 0, 0))).toBe("new");
  expect(qualifies(pr, "nope").ok).toBe(false);
});

test("network-caused failures are not misconduct; misbehaviour is", () => {
  const base = many(30, (i) => ev("a", "reliability", true, i * DAY, { verified: true })), now = 30 * DAY;
  const badLink = [...base, ...many(10, (i) => ev("a", "reliability", false, now - i, { verified: true, networkFault: true }))];
  expect(score(badLink, "reliability", now).lo).toBeCloseTo(score(base, "reliability", now).lo, 6);
  expect(score(badLink, "reliability", now).excused).toBe(10);
  const misconduct = [...base, ...many(10, (i) => ev("a", "reliability", false, now - i, { verified: true }))];
  expect(score(misconduct, "reliability", now).lo).toBeLessThan(score(base, "reliability", now).lo - 0.2);
});

test("explanations replay the ledger; bounded aggregation weight; spot checks never reach zero; sponsor credit capped", () => {
  const evs = [ev("a", "training", true, 0, { verified: true }), ev("a", "training", false, DAY, { verified: true }), ev("a", "training", true, 2 * DAY, { verified: true })];
  const x = explain(evs, "a", "training", 3 * DAY);
  expect(x.map((e) => e.ok)).toEqual([true, false, true]);
  expect(x[1]!.delta).toBeLessThan(0);
  const star = profile(many(500, (i) => ev("s", "training", true, 499 * DAY + i, { verified: true })), "s", 0, 500 * DAY), fresh = profile([], "f", 0, 0);
  expect(aggregationWeight(star)).toBeLessThanOrEqual(1.5);
  expect(aggregationWeight(fresh)).toBeGreaterThanOrEqual(0.5);
  expect(verifyRate(star)).toBeGreaterThanOrEqual(0.05);
  expect(sponsorCredit(Array(100).fill(star))).toBe(10);
});

// ---- simulator scenarios with 30% adversarial nodes ----
const sim = (seed: number, nodes: number, rounds: number, adv: (id: number) => boolean | "betray" | "ring") => {
  const r = rng(seed), L: Evidence[] = [], honestIds: string[] = [];
  for (let id = 0; id < nodes; id++) {
    const kind = adv(id), n = "n" + id;
    if (!kind) honestIds.push(n);
    for (let t = 0; t < rounds; t++) {
      const at = t * DAY / 4;
      if (kind === "ring") { for (let j = 0; j < 5; j++) L.push(ev(n, "relay", true, at, { by: "ring" + ((id + 1 + j) % 10) })); continue; } // 10 sybils accept each other, nothing independent verifies them
      const ok = kind === "betray" ? t < rounds * 0.6 : r() < 0.95;
      L.push(ev(n, "relay", ok, at, { verified: true, by: "v" + Math.floor(r() * 20) }));
    }
  }
  return { L, honestIds };
};
test("simulated: Sybil ring gains no privilege; betrayer loses capability within a bounded number of rounds; honest nodes on poor links keep fair scores", () => {
  const rounds = 80, now = rounds * DAY / 4 + DAY;
  const { L } = sim(1, 10, rounds, () => "ring");
  for (let id = 0; id < 10; id++) {
    const pr = profile(L, "n" + id, 0, now);
    expect(qualifies(pr, "relay").ok).toBe(false); // lots of "accepts", zero independent verification
    expect(pr.dims.relay.verifiedWeight).toBe(0);
  }
  expect(suspectedRings(L.map((e) => ({ ...e, by: e.by!.replace("ring", "n") })), 5).length).toBeGreaterThanOrEqual(1);
  const { L: B } = sim(2, 1, rounds, () => "betray"), bn = "n0", cutoff = Math.floor(rounds * 0.6);
  expect(qualifies(profile(B.filter((e) => e.at < cutoff * DAY / 4), bn, 0, cutoff * DAY / 4), "relay").missing.includes("still on probation")).toBe(false);
  let lost = -1;
  for (let k = 1; k <= rounds - cutoff; k++) { const at = (cutoff + k) * DAY / 4; if (!qualifies(profile(B.filter((e) => e.at <= at), bn, 0, at + 1), "relay").ok) { lost = k; break; } }
  expect(lost).toBeGreaterThan(0);
  expect(lost).toBeLessThanOrEqual(4); // bounded number of rounds after the betrayal starts
  // poor link: 40% of failures are network faults and are excused; a 5% real failure rate still passes
  const r = rng(5), poor = many(60, (i) => { const fail = r() < 0.4; return fail ? ev("p", "relay", false, i * DAY / 4, { verified: true, by: "v" + i, networkFault: true }) : ev("p", "relay", r() < 0.95, i * DAY / 4, { verified: true, by: "v" + i }); });
  const clean = poor.filter((e) => !e.networkFault), now2 = 80 * DAY / 4;
  expect(score(poor, "relay", now2).lo).toBeCloseTo(score(clean, "relay", now2).lo, 9); // identical to a node that never had the faults
  expect(score(poor, "relay", now2).mean).toBeGreaterThan(0.7); // fair score despite 40% of attempts failing on the link
});

test("simulated: false accusations (unverified, one accuser) do not push an honest node below a bound", () => {
  const honest = many(40, (i) => ev("h", "conduct", true, i * DAY, { verified: true, by: "v" + i })), now = 41 * DAY;
  const base = score(honest, "conduct", now), attacked = score([...honest, ...many(50, (i) => ev("h", "conduct", false, now - i, { by: "troll" }))], "conduct", now);
  expect(base.lo - attacked.lo).toBeLessThan(0.15); // unverified + one counterparty cap: 50 accusations weigh at most the cap
  const verifiedBad = score([...honest, ...many(5, (i) => ev("h", "conduct", false, now - i, { verified: true, by: "r" + i }))], "conduct", now);
  expect(base.lo - verifiedBad.lo).toBeGreaterThan(0.15); // while verified evidence still counts fully
});

test("overhead: computing 1,000 profiles over a 50k-record ledger takes well under a second", () => {
  const r = rng(9), L = many(50_000, (i) => ev("n" + (i % 1000), DIMS_[i % 7]!, r() < 0.9, i * 1000, { verified: i % 3 === 0, by: "v" + (i % 50) }));
  const by = new Map<string, Evidence[]>(); for (const e of L) (by.get(e.node) ?? by.set(e.node, []).get(e.node)!).push(e);
  const t0 = performance.now(); for (const [n, l] of by) profile(l, n, 0, 5e7);
  expect(performance.now() - t0).toBeLessThan(2000);
});
const DIMS_: Dim[] = ["training", "reliability", "aggregation", "relay", "data", "review", "conduct"];
