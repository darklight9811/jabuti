import { expect, test } from "bun:test";
import { langOf } from "./i18n.ts";
import { dataPage, home, type Run } from "./pages.ts";

const run = {
  day: "2026-01-01",
  tokenizer: "bytes",
  steps: 10,
  localSteps: 1,
  batch: 2,
  ctx: 8,
  workers: 1,
  strategy: "sync",
  seconds: 90,
  finalLoss: 1.5,
  lr: 0.001,
  layers: 2,
  dim: 16,
  heads: 2,
  backend: "cpu",
  codec: "none",
  resumed: false,
  lora: 0,
  helpers: 1,
  datasets: ["a/b"],
  otherData: true,
} as unknown as Run;

test("both pages render in every language, and the chosen one is kept across links", () => {
  const two = [run, { ...run, lr: 0.01, finalLoss: 2 }];
  for (const l of ["en", "pt", "zh"] as const) {
    // a missing entry throws
    home(two, l);
    home([], l);
    dataPage(two, new URLSearchParams(), l);
    dataPage([], new URLSearchParams(), l);
  }
  expect(home(two, "pt", new URLSearchParams("lang=pt"))).toContain('href="/data?lang=pt"');
  expect(dataPage(two, new URLSearchParams(), "zh")).toContain("全部数据");
  expect(home(two, "en")).toContain("Train together,");
  expect(langOf(new URLSearchParams(), "zh-CN,zh;q=0.9,en;q=0.8")).toBe("zh");
  expect(langOf(new URLSearchParams("lang=pt"), "zh-CN")).toBe("pt");
  expect(langOf(new URLSearchParams("lang=xx"), null)).toBe("en");
});
