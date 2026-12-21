import { expect, test } from "bun:test";
import { makeBatcher, type FlatMixture, type SourceConfig } from "../datasets/index.ts";
import { isCodeSwitched, langOf, PRESETS } from "./index.ts";

test("language id: PT-BR, English, code, mixed", () => {
  expect(langOf("A educação é um direito de todos os cidadãos e não pode esperar.")).toBe("pt");
  expect(langOf("The government said that it will not change the rules for the people.")).toBe("en");
  expect(langOf("function add(a, b) { return a + b; }\nconst x = items.map((i) => add(i.a, i.b));")).toBe("code");
  expect(langOf("12345 67890")).toBe("unknown");
  expect(isCodeSwitched("Eu acho que o deploy da API não vai funcionar porque the build is broken e o time não sabe")).toBe(true);
  expect(isCodeSwitched("A educação é um direito de todos os cidadãos.")).toBe(false);
});

const src = (id: string, text: string): SourceConfig => ({ id, kind: "inline", modality: "text", text: text.repeat(60) });
const sources = [
  src("pt1", "A educação é um direito de todos e não pode esperar. "),
  src("pt2", "O povo brasileiro quer saúde e trabalho para os seus filhos. "),
  src("en", "The government said that it will not change the rules for the people. "),
  src("code", "function add(a, b) { return a + b; }\nconst x = items.map((i) => add(i.a, i.b));\n"),
];
const entries = ["pt1", "pt2", "en", "code"].map((s) => ({ source: s, weight: s === "pt1" ? 3 : 1, tokenizer: "text/bytes" })); // no lang tags: detected

test("realized language shares match the targets within tolerance (language auto-detected), weights only split within a language", async () => {
  const targets = PRESETS["adapt-to-PT-BR"]!,
    mix: FlatMixture = { id: "m", entries, targets: { pt: 0.6, en: 0.25, code: 0.15 } };
  const d = await makeBatcher(sources, mix, { ctx: 8, B: 8, seed: 3 });
  for (let i = 0; i < 300; i++) d.next();
  const r = d.realized();
  for (const [l, t] of Object.entries(mix.targets!)) expect(Math.abs((r[l] ?? 0) - t)).toBeLessThan(0.04);
  expect(targets.en).toBe(0.25);
});

test("explicit lang tags win over detection; a language with no sources is skipped, not starved", async () => {
  const mix: FlatMixture = {
    id: "m",
    entries: [
      { ...entries[0]!, lang: "pt" },
      { ...entries[2]!, lang: "en" },
    ],
    targets: { pt: 0.5, en: 0.3, code: 0.2 },
  };
  const d = await makeBatcher(sources, mix, { ctx: 8, B: 8, seed: 3 });
  for (let i = 0; i < 200; i++) d.next();
  const r = d.realized();
  expect(r.code).toBeUndefined();
  expect(Math.abs(r.pt! - 0.5 / 0.8)).toBeLessThan(0.05); // renormalised over languages that exist
});

test("without targets the batcher behaves as before (weights only)", async () => {
  const d = await makeBatcher(sources, { id: "m", entries }, { ctx: 8, B: 8, seed: 3 });
  for (let i = 0; i < 50; i++) d.next();
  expect(Object.keys(d.realized()).length).toBeGreaterThan(0);
});
