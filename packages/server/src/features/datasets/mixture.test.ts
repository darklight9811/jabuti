import { expect, test } from "bun:test";
import { checkMixtures, makeBatcher, resolveMixture, type Mixture, type SourceConfig } from "./index.ts";

const e = (source: string, weight: number, extra = {}) => ({ source, weight, tokenizer: "text/bytes", ...extra });
const mixes: Mixture[] = [
  { id: "web", entries: [e("a", 3), e("b", 1)] },
  { id: "code", entries: [e("c", 1, { lang: "code" })] },
  { id: "all", entries: [{ mixture: "web", weight: 2 }, { mixture: "code", weight: 1 }, e("d", 1)] },
];

test("a nested mixture fills the share its weight says, split inside by its own weights", () => {
  const flat = resolveMixture(mixes, "all");
  expect(flat.entries.map((x) => [x.source, x.weight])).toEqual([
    ["a", 1.5],
    ["b", 0.5],
    ["c", 1],
    ["d", 1],
  ]);
  expect(flat.entries.find((x) => x.source === "c")!.lang).toBe("code"); // what the inner entries say is kept
  expect(flat.entries.reduce((n, x) => n + x.weight, 0)).toBe(4); // 2 + 1 + 1
});

test("curriculum: the start and the end of a nested mixture are each split by the inner start and end", () => {
  const flat = resolveMixture(
    [
      { id: "in", entries: [e("a", 1, { weightEnd: 3 }), e("b", 1, { weightEnd: 1 })] },
      { id: "out", entries: [{ mixture: "in", weight: 2, weightEnd: 4 }, e("c", 2, { weightEnd: 0 })] },
    ],
    "out",
  );
  expect(flat.entries.map((x) => [x.source, x.weight, x.weightEnd])).toEqual([
    ["a", 1, 3],
    ["b", 1, 1],
    ["c", 2, 0],
  ]);
});

test("mixtures nest several levels deep, a zero-weight nested one is dropped, and an empty one is refused", () => {
  const deep: Mixture[] = [
    ...mixes,
    {
      id: "top",
      entries: [
        { mixture: "all", weight: 1 },
        { mixture: "web", weight: 0 },
      ],
    },
  ];
  expect(resolveMixture(deep, "top").entries.map((x) => x.weight)).toEqual([0.375, 0.125, 0.25, 0.25, 0, 0]);
  expect(() =>
    resolveMixture(
      [
        { id: "none", entries: [e("a", 0)] },
        { id: "x", entries: [{ mixture: "none", weight: 1 }] },
      ],
      "x",
    ),
  ).toThrow("no weight");
});

test("unknown nested mixtures and cycles are named", () => {
  expect(checkMixtures(mixes)).toBeUndefined();
  expect(checkMixtures([{ id: "x", entries: [{ mixture: "ghost", weight: 1 }] }])).toContain("ghost");
  const loop: Mixture[] = [
    { id: "x", entries: [{ mixture: "y", weight: 1 }] },
    { id: "y", entries: [{ mixture: "x", weight: 1 }, e("a", 1)] },
  ];
  expect(checkMixtures(loop)).toContain("x > y > x");
  expect(() => resolveMixture(loop, "x")).toThrow("themselves");
  expect(checkMixtures([{ id: "self", entries: [{ mixture: "self", weight: 1 }] }])).toContain("themselves");
});

test("a batcher over a nested mixture draws from the nested sources in the right proportion", async () => {
  const src = (id: string, ch: string): SourceConfig => ({ id, kind: "inline", modality: "text", text: ch.repeat(400) }) as SourceConfig;
  const sources = [src("a", "a"), src("b", "b"), src("c", "c")];
  const flat = resolveMixture(
    [
      { id: "ab", entries: [e("a", 1), e("b", 1)] },
      { id: "top", entries: [{ mixture: "ab", weight: 3 }, e("c", 1)] },
    ],
    "top",
  );
  const d = await makeBatcher(sources, flat, { ctx: 8, B: 200, seed: 5 }),
    { x } = d.next(),
    count = (ch: string) => x.filter((t, i) => i % 8 === 0 && t === ch.charCodeAt(0)).length;
  expect(count("c") / 200).toBeGreaterThan(0.15); // a quarter
  expect(count("c") / 200).toBeLessThan(0.35);
  expect(count("a") + count("b") + count("c")).toBe(200);
});
