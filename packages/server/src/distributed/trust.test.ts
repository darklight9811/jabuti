import { expect, test } from "bun:test";
import { newIdentity } from "../governance/index.ts";
import { rng, randn } from "../tensor/index.ts";
import { aggregate, screen } from "./robust.ts";
import { Ledger, verifyLedger } from "./ledger.ts";

const r = rng(3), truth = Float32Array.from({ length: 64 }, () => randn(r));
const honest = (k = 0.05) => Float32Array.from(truth, (x) => x + randn(r) * k);
const err = (g: Float32Array) => Math.sqrt(g.reduce((s, x, i) => s + (x - truth[i]!) ** 2, 0));

test("median, trimmed mean and krum shrug off a huge outlier that wrecks the mean", () => {
  const gs = [honest(), honest(), honest(), honest(), Float32Array.from(truth, (x) => x * -1000)];
  const e = (s: string) => err(aggregate(s, gs));
  expect(e("mean")).toBeGreaterThan(100);
  for (const s of ["median", "trimmed:0.2", "krum"]) expect(e(s)).toBeLessThan(0.5);
  expect(() => aggregate("nope", gs)).toThrow();
});

test("screen: NaN is rejected even with two workers; flipped and noisy updates are outliers with three or more", () => {
  const nan = new Float32Array(64).fill(NaN), shard = (w: string) => w.charCodeAt(0);
  expect(screen([["a", honest()], ["b", nan]], shard).verdict.rejected).toEqual([{ worker: "b", reason: "non-finite values" }]);
  const flip = Float32Array.from(truth, (x) => -x), noise = Float32Array.from(truth, () => randn(r) * 30);
  const v = screen([["a", honest()], ["b", honest()], ["c", honest()], ["d", flip], ["e", noise]], shard).verdict;
  expect(v.rejected.map((x) => x.worker).sort()).toEqual(["d", "e"]);
  expect(v.accepted.sort()).toEqual(["a", "b", "c"]);
  expect(screen([["a", nan]], shard).avg).toBeNull();
  expect(screen([["a", nan], ["b", nan]], shard, "plain").verdict.rejected).toEqual([]); // undefended baseline
});

test("replicas: a pair that disagrees loses the member farther from the crowd; with no crowd both go; matching pairs count once", () => {
  const shard = (w: string) => ({ a1: 1, a2: 1, b1: 2, b2: 2, c1: 3, c2: 3 })[w] ?? 0, a = honest(), b = honest(), c = honest(), liar = Float32Array.from(a, (x) => x + 5);
  const s = screen([["a1", a], ["a2", liar], ["b1", b], ["b2", b], ["c1", c], ["c2", c]], shard);
  expect(s.verdict.rejected).toEqual([{ worker: "a2", reason: "replica mismatch" }]);
  expect(s.verdict.accepted.sort()).toEqual(["a1", "b1", "b2", "c1", "c2"]);
  const lone = screen([["a1", a], ["a2", liar]], shard);
  expect(lone.avg).toBeNull();
  expect(lone.verdict.rejected.length).toBe(2);
});

test("ledger: signed hash chain verifies; editing, deleting or re-signing with another key is caught", async () => {
  const id = await newIdentity(), L = new Ledger(id), w = new Uint8Array([1, 2, 3]);
  for (let i = 0; i < 4; i++) L.append(i, { accepted: ["w1", "w2"], rejected: i === 2 ? [{ worker: "w3", reason: "non-finite values" }] : [] }, w);
  await L.flush();
  expect(await verifyLedger(L.entries, id.publicKey)).toEqual({ ok: true });
  const copy = () => structuredClone(L.entries);
  const edited = copy(); edited[2]!.rejected = []; // hide a rejection
  expect(await verifyLedger(edited, id.publicKey)).toMatchObject({ ok: false, badAt: 2, reason: "entry was modified" });
  const cut = copy(); cut.splice(1, 1);
  expect(await verifyLedger(cut, id.publicKey)).toMatchObject({ ok: false, reason: "chain broken" });
  expect(await verifyLedger(L.entries, (await newIdentity()).publicKey)).toMatchObject({ ok: false, reason: "bad signature" });
});
