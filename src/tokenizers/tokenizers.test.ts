import { expect, test } from "bun:test";
import { BPE, b2u } from "./text/bpe.ts";
import { get, list } from "./index.ts";

test("text/bytes round-trips and is discoverable by modality", () => {
  const t = get("text/bytes");
  expect(t.decode(t.encode("jabuti 🐢"))).toBe("jabuti 🐢");
  expect(list("text").map((x) => x.id)).toContain("text/bytes");
  expect(list("audio")).toEqual([]);
});

test("byte-level BPE applies merges by rank and round-trips any text", () => {
  const vocab: Record<string, number> = {};
  [...b2u.values()].forEach((c, i) => (vocab[c] = i));
  vocab["he"] = 256; vocab["hel"] = 257;
  const t = new BPE("t", vocab, [["h", "e"], ["he", "l"]]);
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
