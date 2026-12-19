import { expect, test } from "bun:test";
import { Compressor, decodePayload, encodePayload } from "./helpers/codecs.ts";
import { rng, randn } from "../tensor/index.ts";

const r = rng(5),
  x = Float32Array.from({ length: 1000 }, () => randn(r));

test("f32 is exact; int8 is ~4x smaller with small error", () => {
  expect(decodePayload(encodePayload("f32", x))).toEqual(x);
  const p = encodePayload("int8", x),
    y = decodePayload(p);
  expect(p.bytes.length).toBeLessThan(x.length * 4 * 0.27);
  const maxErr = Math.max(...x.map((v, i) => Math.abs(v - y[i]!)));
  expect(maxErr).toBeLessThan(0.03 * Math.max(...x.map(Math.abs)));
});

test("top-k keeps the biggest entries and zeroes the rest", () => {
  const p = encodePayload("topk:0.1", x),
    y = decodePayload(p),
    kept = y.filter((v) => v !== 0).length;
  expect(kept).toBe(100);
  expect(p.bytes.length).toBeLessThan(x.length * 4 * 0.25);
  const thr = [...x.map(Math.abs)].sort((a, b) => b - a)[99]!;
  y.forEach((v, i) => (v !== 0 ? expect(v).toBe(x[i]!) : expect(Math.abs(x[i]!)).toBeLessThanOrEqual(thr)));
  expect(encodePayload("topk8:0.1", x).bytes.length).toBeLessThan(p.bytes.length);
});

test("error feedback: everything unsent is eventually sent", () => {
  const c = new Compressor("topk:0.05"),
    total = new Float32Array(x.length);
  const N = 300; // same vector every round: with feedback the running mean of what was sent converges to x
  for (let i = 0; i < N; i++) decodePayload(c.compress(x)).forEach((v, j) => (total[j]! += v));
  const err = Math.max(...x.map((v, j) => Math.abs(total[j]! / N - v)));
  expect(err).toBeLessThan(0.1);
  const plain = new Float32Array(x.length);
  for (let i = 0; i < N; i++) decodePayload(encodePayload("topk:0.05", x)).forEach((v, j) => (plain[j]! += v));
  expect(Math.max(...x.map((v, j) => Math.abs(plain[j]! / N - v)))).toBeGreaterThan(err * 2); // without feedback small entries never arrive
});

test("unknown codec is rejected", () => {
  expect(() => encodePayload("zip", x)).toThrow();
});
