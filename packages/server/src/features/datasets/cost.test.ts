import { expect, test } from "bun:test";
import { makeBatcher, openSource, type SourceConfig } from "./index.ts";

const text = "alpha beta\n\nGamma  delta\n\nalpha   BETA\n\nepsilon\n\ngamma delta";
const collect = async (c: SourceConfig) => {
  const out: string[] = [];
  for await (const s of openSource(c).samples()) out.push(s.raw as string);
  return out;
};

test("dedup drops repeated paragraphs (case and spacing ignored), keeps first occurrences and order", async () => {
  const base = { id: "t", kind: "inline", modality: "text", text } as const;
  expect((await collect(base))[0]).toBe(text);
  expect((await collect({ ...base, dedup: true }))[0]).toBe("alpha beta\n\nGamma  delta\n\nepsilon");
  expect(await collect({ ...base, text: "same\n\nsame", dedup: true })).toEqual(["same"]);
});

test("curriculum: mixture weights move from weight to weightEnd as progress goes 0 -> 1", async () => {
  const sources: SourceConfig[] = [
    { id: "a", kind: "inline", modality: "text", text: "a".repeat(300) },
    { id: "b", kind: "inline", modality: "text", text: "b".repeat(300) },
  ];
  const mix = {
    id: "m",
    entries: [
      { source: "a", weight: 1, weightEnd: 0, tokenizer: "text/bytes" },
      { source: "b", weight: 0, weightEnd: 1, tokenizer: "text/bytes" },
    ],
  };
  const d = await makeBatcher(sources, mix, { ctx: 8, B: 8, seed: 1 }),
    share = (p: number) => {
      let b = 0,
        n = 0;
      for (let i = 0; i < 50; i++) {
        const x = d.next(p).x;
        for (const t of x) {
          n++;
          if (t === 98) b++;
          else if (t !== 97) n--; // the end marker closing each document
        }
      }
      return b / n;
    };
  expect(share(0)).toBe(0);
  expect(share(1)).toBe(1);
  const mid = share(0.5);
  expect(mid).toBeGreaterThan(0.35);
  expect(mid).toBeLessThan(0.65);
});

test("issue 27: near-duplicate dedup drops lightly edited copies but keeps different text", async () => {
  const a = "O Banco Central anunciou hoje que a taxa básica de juros será mantida em dez por cento ao ano pelo comitê.";
  const near = "O Banco Central anunciou hoje que a taxa básica de juros será mantida em dez por cento ao ano pelo comitê!!";
  const edited = "O Banco Central anunciou hoje que a taxa básica de juros será mantida em onze por cento ao ano pelo comitê."; // one word changed
  const other = "A seleção brasileira venceu o jogo de ontem com dois gols no segundo tempo e segue líder do grupo.";
  const base = { id: "n", kind: "inline", modality: "text", text: [a, near, edited, other].join("\n\n") } as const;
  expect((await collect({ ...base, dedup: true }))[0]!.split("\n\n").length).toBe(4); // exact dedup cannot see them
  expect((await collect({ ...base, nearDedup: 0.6 }))[0]).toBe([a, other].join("\n\n"));
  expect((await collect({ ...base, nearDedup: 0.99 }))[0]!.split("\n\n").length).toBe(3); // only the punctuation-only change is the same text
});
