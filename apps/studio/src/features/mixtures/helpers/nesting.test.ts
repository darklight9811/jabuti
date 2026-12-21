import { expect, test } from "bun:test";
import { contains, joinable } from "./nesting";

const src = (source: string) => ({ source, weight: 1, tokenizer: "text/bytes" });
const ref = (mixture: string) => ({ mixture, weight: 1 });
const mixes = [
  { id: "a", entries: [src("s")] },
  { id: "b", entries: [ref("a")] },
  { id: "c", entries: [ref("b"), src("t")] },
  { id: "d", entries: [src("u")] },
];

test("a mixture contains what is inside what is inside it", () => {
  expect(contains(mixes, "c", "a")).toBe(true);
  expect(contains(mixes, "a", "c")).toBe(false);
  expect(contains(mixes, "d", "a")).toBe(false);
});

test("only mixtures that would not make a loop, and are not already in, can join", () => {
  expect(joinable(mixes, "a").map((m) => m.id)).toEqual(["d"]); // b and c have a inside
  expect(joinable(mixes, "c").map((m) => m.id)).toEqual(["a", "d"]); // b is already directly in c
});
