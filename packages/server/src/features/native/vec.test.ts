import { afterAll, expect, test } from "bun:test";
import { decodePayload, encodePayload } from "../distributed/helpers/codecs.ts";
import { clipL2 } from "../privacy/index.ts";
import { parseSafetensors, writeSafetensors } from "../model/io/safetensors.ts";
import { maskUpdate, newKeyPair, sumMasked } from "../privacy/index.ts";
import { libBuilt } from "./lib.ts";
import { setNativeVec, vec } from "./vec.ts";

const on = libBuilt();
afterAll(() => setNativeVec(true));
const both = <T>(f: () => T) => {
  setNativeVec(false);
  const a = f();
  setNativeVec(true);
  return [a, f()] as const;
};
const data = (n: number, seed = 1) => {
  let s = seed;
  return Float32Array.from({ length: n }, () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 6);
};
const bytes = (b: Uint8Array) => Array.from(b);

test.skipIf(!on)("every codec encodes and decodes bit-for-bit like the TypeScript one", () => {
  expect(vec()).not.toBeNull();
  for (const n of [1, 7, 255, 256, 257, 1000, 70001]) {
    const x = data(n, n);
    x[0] = 0;
    if (n > 3) {
      x[2] = NaN;
      x[3] = -0;
    }
    for (const c of ["bf16", "int8", "topk:0.05", "topk8:0.2", "topk:1"]) {
      const [a, b] = both(() => encodePayload(c, x));
      expect(bytes(b.bytes)).toEqual(bytes(a.bytes));
      const [da, db] = both(() => decodePayload(a));
      expect(Array.from(db)).toEqual(Array.from(da));
    }
  }
  const zeros = new Float32Array(300),
    [za, zb] = both(() => encodePayload("topk:0.1", zeros));
  expect(bytes(zb.bytes)).toEqual(bytes(za.bytes));
});

test.skipIf(!on)("clipping, safetensors halves and secure-aggregation masks match the TypeScript", async () => {
  const [ca, cb] = both(() => {
    const x = data(5000, 3);
    const f = clipL2(x, 1);
    return [f, Array.from(x)];
  });
  expect(cb[0]).toBeCloseTo(ca[0] as number, 6);
  expect((cb[1] as number[]).every((v, i) => Math.abs(v - (ca[1] as number[])[i]!) < 1e-6)).toBe(true);

  const u16 = (n: number) => Uint16Array.from({ length: n }, (_, i) => (i * 2654435761) & 0xffff);
  for (const dtype of ["F16", "BF16"]) {
    const raw = u16(5000),
      header = JSON.stringify({ t: { dtype, shape: [5000], data_offsets: [0, 10000] } }),
      hb = new TextEncoder().encode(header);
    const buf = new Uint8Array(8 + hb.length + 10000);
    new DataView(buf.buffer).setBigUint64(0, BigInt(hb.length), true);
    buf.set(hb, 8);
    buf.set(new Uint8Array(raw.buffer), 8 + hb.length);
    const [a, b] = both(() => parseSafetensors(buf).get("t")!.data);
    expect(Array.from(b, (v) => (Object.is(v, NaN) ? "nan" : v))).toEqual(Array.from(a, (v) => (Object.is(v, NaN) ? "nan" : v)));
  }
  const rt = parseSafetensors(writeSafetensors(new Map([["w", { shape: [3], data: Float32Array.of(1, 2, 3.5) }]])));
  expect(Array.from(rt.get("w")!.data)).toEqual([1, 2, 3.5]);

  const [ka, kb] = [await newKeyPair(), await newKeyPair()],
    roster = { epoch: 1, keys: { a: ka.publicKey, b: kb.publicKey } };
  const ua = data(1000, 5),
    ub = data(1000, 6);
  const run = async () => {
    const p = [await maskUpdate({ update: ua, clip: 4, me: "a", roster, priv: ka.privateKey, step: 2 }), await maskUpdate({ update: ub, clip: 4, me: "b", roster, priv: kb.privateKey, step: 2 })];
    return { p, sum: sumMasked(p, 4) };
  };
  setNativeVec(true);
  const n = await run();
  expect(Array.from(n.sum).every((v, i) => Math.abs(v - (ua[i]! + ub[i]!)) < 1e-5)).toBe(true);
  // a peer on the TypeScript path must produce the same masked bytes as one on the Rust path
  const only = async (me: "a" | "b", pk: CryptoKey) => maskUpdate({ update: me === "a" ? ua : ub, clip: 4, me, roster, priv: pk, step: 2 });
  const rustA = await only("a", ka.privateKey);
  setNativeVec(false);
  const tsA = await only("a", ka.privateKey);
  setNativeVec(true);
  expect(bytes(rustA)).toEqual(bytes(tsA));
});

test.skipIf(!on)("gaussians come out standard normal", () => {
  const g = vec()!.gaussians(200001),
    m = g.reduce((s, v) => s + v, 0) / g.length,
    v = g.reduce((s, x) => s + (x - m) ** 2, 0) / g.length;
  expect(Math.abs(m)).toBeLessThan(0.02);
  expect(Math.abs(v - 1)).toBeLessThan(0.03);
});
