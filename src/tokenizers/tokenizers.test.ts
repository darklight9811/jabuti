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
