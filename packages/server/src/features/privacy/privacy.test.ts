import { expect, test } from "bun:test";
import { Accountant, addNoise, clipL2, epsilon, maskUpdate, newKeyPair, rosterTag, sumMasked } from "./index.ts";

test("clipping bounds the norm and leaves small updates alone", () => {
  const x = Float32Array.from([3, 4]);
  expect(clipL2(x, 1)).toBeCloseTo(0.2);
  expect(Math.hypot(...x)).toBeCloseTo(1);
  const y = Float32Array.from([0.1, 0.1]);
  expect(clipL2(y, 1)).toBe(1);
});

test("noise has the requested std", () => {
  const x = new Float32Array(20000);
  addNoise(x, 2);
  const m = x.reduce((a, b) => a + b, 0) / x.length,
    sd = Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / x.length);
  expect(Math.abs(m)).toBeLessThan(0.08);
  expect(sd).toBeGreaterThan(1.9);
  expect(sd).toBeLessThan(2.1);
});

test("epsilon: finite, grows with rounds, shrinks with noise, infinite without noise", () => {
  const e = (z: number, t: number) => epsilon(Array(t).fill(z));
  expect(e(1, 1)).toBeGreaterThan(3);
  expect(e(1, 1)).toBeLessThan(8);
  expect(e(1, 100)).toBeGreaterThan(e(1, 10));
  expect(e(4, 10)).toBeLessThan(e(1, 10));
  expect(epsilon([0])).toBe(Infinity);
  const a = new Accountant();
  a.add(2);
  a.add(2);
  expect(a.epsilon).toBeCloseTo(e(2, 2));
});

test("secure sum: masks cancel exactly, one masked update alone looks nothing like the update, a stale roster does not cancel", async () => {
  const ids = ["w1", "w2", "w3"],
    kps = await Promise.all(ids.map(() => newKeyPair()));
  const roster = { epoch: 0, keys: Object.fromEntries(ids.map((w, i) => [w, kps[i]!.publicKey])) };
  const ups = ids.map((_, i) => Float32Array.from({ length: 200 }, (_, j) => Math.sin(i * 7 + j) * 0.01)),
    clip = 1;
  const masked = await Promise.all(ids.map((w, i) => maskUpdate({ update: ups[i]!, clip, me: w, roster, priv: kps[i]!.privateKey, step: 4 })));
  const sum = sumMasked(masked, clip),
    truth = ups[0]!.map((_, j) => ups[0]![j]! + ups[1]![j]! + ups[2]![j]!);
  expect(Math.max(...truth.map((t, j) => Math.abs(t - sum[j]!)))).toBeLessThan(1e-6);
  expect(Math.max(...sumMasked([masked[0]!], clip).map(Math.abs))).toBeGreaterThan(100); // hidden: huge garbage, not ~0.01
  const other = await maskUpdate({ update: ups[2]!, clip, me: "w3", roster, priv: kps[2]!.privateKey, step: 5 }); // different step = different masks
  expect(Math.max(...sumMasked([masked[0]!, masked[1]!, other], clip).map((v, j) => Math.abs(v - truth[j]!)))).toBeGreaterThan(100);
  expect(rosterTag(roster)).not.toBe(rosterTag({ ...roster, epoch: 1 }));
});

test("epsilon matches the closed-form optimum of the RDP bound (issue 25's reference): never below it, within 2%", () => {
  const L = Math.log(1 / 1e-5);
  for (const [z, T] of [
    [0.8, 1],
    [1, 10],
    [2, 50],
    [4, 200],
    [10, 1000],
    [0.5, 3],
  ] as const) {
    const rho = T / (2 * z * z),
      reference = rho + 2 * Math.sqrt(rho * L); // min over a of a*rho + L/(a-1), at a = 1 + sqrt(L/rho)
    const got = epsilon(Array(T).fill(z));
    expect(got).toBeGreaterThanOrEqual(reference - 1e-9);
    expect(got).toBeLessThan(reference * 1.02);
  }
  const mixed = [1, 2, 3, 4],
    rho = mixed.reduce((s, z) => s + 1 / (2 * z * z), 0); // different noise per round adds up the same way
  expect(epsilon(mixed)).toBeLessThan((rho + 2 * Math.sqrt(rho * L)) * 1.02);
});
