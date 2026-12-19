import { expect, test } from "bun:test";
import { buildCard, buildDatasheet, cardBlockers, cardIntact, diffCards, hfFrontMatter, renderCard, type ReleaseInput } from "./index.ts";

const full = (): ReleaseInput => ({
  identity: {
    name: "jabuti",
    version: "1.0.0",
    type: "stable",
    manifestHash: "ab".repeat(32),
    base: { name: "base-x", license: "Apache-2.0", hash: "cd".repeat(32) },
    tokenizer: { id: "bpe-32k", hash: "ef".repeat(32) },
    params: 1e8,
    contextLength: 1024,
    precision: "fp32",
  },
  authored: { intendedUse: "chat in PT-BR", outOfScope: "medical advice", limitations: "small model", failureModes: "hallucinates dates", reviewed: true },
  training: {
    steps: 1000,
    tokens: 5e8,
    mixture: [
      { source: "wiki-pt", lang: "pt", share: 0.5, realized: 0.4987 },
      { source: "code", lang: "code", share: 0.5, realized: 0.5013 },
    ],
    strategy: "async+delta",
    nodes: { contributor: 12, receiver: 3 },
    kWh: 120,
    gridGCo2PerKWh: 100,
    computeHours: 300,
  },
  evals: [
    { suite: "ptbr/culture", version: "3", datasetHash: "12".repeat(32), score: 0.61, ci: [0.58, 0.64], base: 0.5, previous: 0.63, breakdown: { sul: 0.6, norte: 0.55 } },
    { suite: "en/mmlu-lite", version: "1", datasetHash: "34".repeat(32), score: 0.4 },
  ],
  safety: {
    attackSuccessRate: 0.12,
    overRefusalRate: 0.05,
    byCategory: { violence: { asr: 0.1, overRefusal: 0.02 } },
    findings: ["jailbreak via roleplay"],
    restrictedItems: ["SECRET-REDTEAM-PROMPT-123"],
  },
  licences: { weights: "apache-2.0", acceptableUse: "AUP v1", compatible: true },
  governance: {
    approvals: [
      { node: "node-secret-1", at: 5 },
      { node: "node-secret-2", at: 7 },
    ],
    gates: ["evals", "safety"],
    contact: "security@example.org",
    nodeIds: ["node-secret-1"],
  },
  repro: { seed: 1, codeVersion: "abc123", jobHash: "99".repeat(32), evalCommand: "bun src/cli.ts evals-gate" },
  datasheets: ["ptbr-main"],
});

test("full record: every required section, no gaps, regression highlighted, schema fields present", () => {
  const c = buildCard(full());
  expect(c.schema).toBe("jabuti.card/1");
  expect(Object.keys(c.sections)).toEqual(["identity", "authored", "training", "evaluation", "safety", "licences", "governance", "reproducibility", "datasheets"]);
  expect(c.gaps).toEqual([]);
  expect(cardBlockers(c)).toEqual([]);
  const ev = (c.sections as any).evaluation[0];
  expect(ev.regression).toBe(true); // 0.61 < previous 0.63
  expect(ev.vsBase).toBe(0.11);
  expect((c.sections as any).training.co2Kg).toBe(12); // 120 kWh * 100 g/kWh
  expect(renderCard(c, "en")).toContain("REGRESSION");
  expect(hfFrontMatter(c)).toContain("base_model: base-x");
  expect(cardIntact(c)).toBe(true);
  const t = structuredClone(c);
  (t.sections as any).evaluation[0].score = 0.99;
  expect(cardIntact(t)).toBe(false); // tampering detected
});

test("missing inputs become explicit gaps and block a stable release; nightly is not blocked", () => {
  const r = full();
  delete r.safety;
  delete r.evals;
  r.authored!.reviewed = false;
  const c = buildCard(r);
  expect(c.gaps).toEqual(expect.arrayContaining(["safety", "evals"]));
  expect(cardBlockers(c)).toEqual(expect.arrayContaining(["missing: safety", "needs review: authored"]));
  expect(renderCard(c, "en")).toContain("Missing information");
  const n = buildCard({ ...r, identity: { ...r.identity!, type: "nightly" } });
  expect(cardBlockers(n)).toEqual([]);
  const noCulture = buildCard({ ...full(), evals: [{ suite: "en/x", version: "1", datasetHash: "00", score: 1 }] });
  expect(noCulture.gaps).toContain("evals.culture");
});

test("determinism: byte-identical output; PT and EN carry identical numbers", () => {
  expect(JSON.stringify(buildCard(full()))).toBe(JSON.stringify(buildCard(full())));
  const c = buildCard(full()),
    en = renderCard(c, "en"),
    pt = renderCard(c, "pt"),
    nums = (s: string) => (s.match(/\d+(\.\d+)?/g) ?? []).join(",");
  expect(nums(pt)).toBe(nums(en));
  expect(pt).toContain("Avaliação");
  expect(pt).not.toContain("Evaluation");
});

test("redaction: restricted red-team items and node identifiers never appear", () => {
  const c = buildCard(full()),
    all = JSON.stringify(c) + renderCard(c, "en") + renderCard(c, "pt");
  expect(all).not.toContain("SECRET-REDTEAM-PROMPT-123");
  expect(all).not.toContain("node-secret");
  expect((c.sections as any).governance.approvals).toBe(2); // counts only
});

test("diff between releases", () => {
  const a = buildCard(full()),
    r = full();
  r.evals![0]!.score = 0.7;
  r.identity!.version = "1.0.1";
  const d = diffCards(a, buildCard(r)).map((x) => x.path);
  expect(d).toContain("identity.version");
  expect(d.some((p) => p.startsWith("evaluation"))).toBe(true);
  expect(diffCards(a, a)).toEqual([]);
});

test("datasheet: composition and ratios match the fixture exactly; gaps and regional skew are reported", () => {
  const d = buildDatasheet({
    id: "ptbr-main",
    sources: [
      { id: "wiki", license: "CC-BY-SA-4.0", lang: "pt", region: "sudeste", samples: 100, tokens: 600 },
      { id: "news", license: "CC-BY-4.0", lang: "pt", region: "sudeste", samples: 50, tokens: 200 },
      { id: "code", license: "MIT", lang: "code", samples: 10, tokens: 200 },
    ],
    preprocessing: { dedupRemoved: 7, piiRedacted: 3 },
    motivation: "PT-BR base",
  });
  expect(d.composition).toMatchObject({ sources: 3, samples: 160, tokens: 1000, byLanguage: { pt: 0.8, code: 0.2 }, licences: ["CC-BY-4.0", "CC-BY-SA-4.0", "MIT"] });
  expect(d.composition.byRegion).toEqual({ sudeste: 0.8, unknown: 0.2 });
  expect(d.biasNotes).toEqual(expect.arrayContaining(['over half of the tokens come from region "sudeste"', "20% of the tokens have no region metadata"]));
  expect(d.preprocessing!.piiRedacted).toBe(3); // from the real report
  expect(d.gaps).toEqual(expect.arrayContaining(["collection", "deletion"]));
  expect(d.gaps).not.toContain("motivation");
});
