import { expect, test } from "bun:test";
import { fromGPT2, GPT, parseSafetensors, toGPT2, writeSafetensors } from "./index.ts";
import { rng } from "../tensor/index.ts";

const cfg = { vocab: 30, ctx: 8, dim: 16, heads: 4, layers: 2 };
const randomize = (m: GPT) => {
  const r = rng(7);
  m.params.forEach((p) => p.t.data.forEach((_, i, a) => (a[i] = r() - 0.5)));
  return m;
};

test("GPT-2 layout round-trips through safetensors with identical logits", () => {
  const a = randomize(new GPT(cfg)),
    bytes = writeSafetensors(toGPT2(a));
  const b = fromGPT2(parseSafetensors(bytes), cfg),
    ids = Int32Array.from({ length: 8 }, (_, i) => (i * 5) % 30);
  expect(b.forward(ids, 1, 8).data).toEqual(a.forward(ids, 1, 8).data);
});

test("reads F16 and BF16", () => {
  const hdr = JSON.stringify({ a: { dtype: "F16", shape: [2], data_offsets: [0, 4] }, b: { dtype: "BF16", shape: [1], data_offsets: [4, 6] } }).padEnd(120, " ");
  const buf = new Uint8Array(8 + 120 + 6),
    dv = new DataView(buf.buffer);
  dv.setBigUint64(0, 120n, true);
  buf.set(new TextEncoder().encode(hdr), 8);
  dv.setUint16(128, 0x3c00, true);
  dv.setUint16(130, 0xc000, true);
  dv.setUint16(132, 0x3fc0, true); // 1, -2 | 1.5
  const t = parseSafetensors(buf);
  expect([...t.get("a")!.data]).toEqual([1, -2]);
  expect(t.get("b")!.data[0]).toBe(1.5);
});
