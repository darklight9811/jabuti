import { expect, test } from "bun:test";
import { BPE, b2u } from "./app/text/bpe.ts";
import { get, list } from "./index.ts";

test("text/bytes round-trips and is discoverable by modality", () => {
  const t = get("text/bytes");
  expect(t.decode(t.encode("jabuti 🐢"))).toBe("jabuti 🐢");
  expect(list("text").map((x) => x.id)).toContain("text/bytes");
  expect(list("audio").map((x) => x.id)).toEqual(["audio/mulaw"]);
});

test("byte-level BPE applies merges by rank and round-trips any text", () => {
  const vocab: Record<string, number> = {};
  [...b2u.values()].forEach((c, i) => (vocab[c] = i));
  vocab["he"] = 256;
  vocab["hel"] = 257;
  const t = new BPE("t", vocab, [
    ["h", "e"],
    ["he", "l"],
  ]);
  expect([...t.encode("hel")]).toEqual([257]);
  expect([...t.encode("he")]).toEqual([256]);
  const s = "olá, ação 🐢 hello";
  expect(t.decode(t.encode(s))).toBe(s);
});

import { compare, trainBPE } from "./index.ts";
test("trained BPE learns accented PT-BR words and beats bytes", () => {
  const corpus = ["a informação da nação e a educação do coração. ".repeat(30)];
  const t = trainBPE("pt", corpus, 300);
  expect(t.vocabSize).toBeGreaterThan(256);
  const s = "informação e coração";
  expect(t.decode(t.encode(s))).toBe(s);
  const [pt, bytes] = compare(s, [t, get("text/bytes")]);
  expect(pt!.tokens).toBeLessThan(bytes!.tokens / 2);
  expect(trainBPE("pt", corpus, 300).merges).toEqual(t.merges); // deterministic
});

import { efficiency, trainBPEWeighted } from "./index.ts";

const PT = "A informação e a educação chegam à população brasileira. Os cidadãos têm direito à saúde e à previdência. ".repeat(40);
const EN = "The quick brown fox jumps over the lazy dog while the information travels through the network quickly. ".repeat(40);
const CODE = "function add(a, b) { return a + b; }\nconst result = items.map((item) => add(item.a, item.b));\nfor (let i = 0; i < n; i++) { console.log(i); }\n".repeat(40);

test("extending a base vocab keeps its ids, round-trips, helps PT-BR and does not hurt English or code", () => {
  const base = trainBPEWeighted("base", [{ texts: [EN] }, { texts: [CODE] }], 340);
  const ext = trainBPEWeighted(
    "ext",
    [
      { texts: [EN], weight: 1 },
      { texts: [CODE], weight: 1 },
      { texts: [PT], weight: 2 },
    ],
    420,
    base,
  );
  expect(ext.vocabSize).toBeGreaterThan(base.vocabSize);
  for (const [tok, id] of Object.entries(base.vocab)) expect(ext.vocab[tok]).toBe(id); // ids stable
  expect(ext.merges.slice(0, base.merges.length)).toEqual(base.merges);
  const probe = { pt: "A educação e a informação da população.", en: "The quick brown fox and the lazy dog.", code: "const r = items.map((item) => add(item.a, item.b));" };
  for (const s of Object.values(probe)) expect(ext.decode(ext.encode(s))).toBe(s);
  const [eb, ee] = [efficiency(base, probe), efficiency(ext, probe)];
  expect(ee.pt!).toBeLessThan(eb.pt! * 0.9); // PT-BR gets cheaper
  expect(ee.en!).toBeLessThanOrEqual(eb.en! * 1.02); // English not worse (stated tolerance 2%)
  expect(ee.code!).toBeLessThanOrEqual(eb.code! * 1.02);
});

test("weights shift which language the merges serve; a PT-heavy mix beats an EN-heavy one on PT", () => {
  const mix = (w: number) =>
    trainBPEWeighted(
      "m",
      [
        { texts: [PT], weight: w },
        { texts: [EN], weight: 1 },
      ],
      330,
    );
  const ptText = "A informação e a educação chegam à população.";
  expect(efficiency(mix(8), { x: ptText }).x!).toBeLessThan(efficiency(mix(0.125), { x: ptText }).x!);
});

test("TS encoder: a stream of more unique words than the cache holds still round-trips, decode skips unknown ids", () => {
  const tok = trainBPE("c", ["olá mundo, olá ação ".repeat(50)], 300);
  const text = Array.from({ length: 120_000 }, (_, i) => `w${i}ç`).join(" "); // more unique words than the 100k the cache keeps
  const ids = tok.encodeJs(text);
  expect(tok.decode(ids)).toBe(text);
  expect(tok.decode(Int32Array.from([...tok.encodeJs("olá"), 999_999]))).toBe("olá"); // an id outside the vocab adds nothing
});
