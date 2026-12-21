import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeBatcher, openSource, type FlatMixture, type SourceConfig } from "../datasets/index.ts";
import { filterPairs, loadPairs, pairTasks, pairTexts, type Pair } from "./index.ts";

const good: Pair[] = [
  { id: "1", pt: "A educação é um direito de todos os cidadãos.", en: "Education is a right of all citizens." },
  { id: "2", pt: "O povo brasileiro quer saúde e trabalho.", en: "The Brazilian people want health and work." },
  { id: "3", pt: "Bom dia, como você está hoje?", en: "Good morning, how are you today?" },
];
const lic = { license: "CC-BY-4.0", origin: "tatoeba" };

test("alignment filters drop misaligned, untranslated, swapped, duplicated and unlicensed pairs, with reasons", () => {
  const bad: Pair[] = [
    { id: "x1", pt: "Olá.", en: "Hello, this is a very long English sentence that has nothing to do with a one word greeting at all." },
    { id: "x2", pt: "The same text here", en: "the  same text here" },
    { id: "x3", pt: "The people want health and work for all.", en: "O povo quer saúde e trabalho para todos os brasileiros." }, // swapped
    { ...good[0]!, id: "x4" },
    { id: "x5", pt: "", en: "Empty" },
    { id: "x6", pt: "Sem licença aqui mesmo.", en: "No licence here either.", license: "", origin: "" },
  ];
  const { kept, dropped } = filterPairs([...good, ...bad], lic);
  expect(kept.map((p) => p.id)).toEqual(["1", "2", "3"]);
  const why = Object.fromEntries(dropped.map((d) => [d.id, d.reason]));
  expect(why.x1).toContain("misaligned");
  expect(why.x2).toContain("identical");
  expect(why.x3).toContain("wrong language");
  expect(why.x4).toContain("duplicate");
  expect(why.x5).toContain("short");
  expect(filterPairs([good[0]!]).dropped[0]!.reason).toContain("licence"); // no source licence either
});

test("a parallel source feeds mixtures: tagged both-direction samples carrying the pair id, lang 'parallel'", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-par-"));
  await Bun.write(join(dir, "a.jsonl"), good.map((p) => JSON.stringify(p)).join("\n") + "\n" + JSON.stringify({ id: "bad", pt: "ok", en: "ok" }) + "\n");
  expect((await loadPairs(dir)).length).toBe(4);
  const cfg: SourceConfig = { id: "par", kind: "parallel", modality: "text", path: dir, ...lic };
  const ids: string[] = [],
    texts: string[] = [];
  for await (const s of openSource(cfg).samples()) {
    ids.push(s.id);
    texts.push(s.raw as string);
  }
  expect(ids.length).toBe(6); // 3 pairs x 2 directions; the identical-sides pair is gone
  expect(ids[0]).toBe("par:pair:1:0");
  expect(texts[0]).toBe("[pt] A educação é um direito de todos os cidadãos.\n[en] Education is a right of all citizens.");
  expect(texts[1]!.startsWith("[en] Education")).toBe(true);
  const mix: FlatMixture = { id: "m", targets: { parallel: 1 }, entries: [{ source: "par", weight: 1, tokenizer: "text/bytes" }] };
  const d = await makeBatcher([{ ...cfg, license: lic.license, origin: lic.origin }], mix, { ctx: 8, B: 2, seed: 1 });
  d.next();
  expect(d.realized()).toEqual({ parallel: 1 });
  expect(pairTexts(good[0]!, "pt-en").length).toBe(1);
});

test("eval tasks from pairs: translation and retrieval items with the right answer and pair ids", () => {
  const t = pairTasks(good, 3, 2) as { translation: any[]; retrieval: any[] };
  expect(t.translation.length).toBe(3);
  for (const it of t.translation) {
    const p = good.find((g) => g.id === it.meta.pair)!;
    expect(it.choices[it.answer]).toBe(p.en);
    expect(it.prompt).toContain(p.pt);
  }
  for (const it of t.retrieval) {
    const p = good.find((g) => g.id === it.meta.pair)!;
    expect(it.choices[it.answer]).toBe(p.pt);
  }
});
