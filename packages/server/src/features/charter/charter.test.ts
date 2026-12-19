import { expect, test } from "bun:test";
import { checkLicences, releaseBlockers, type ReleaseRecord } from "./index.ts";

test("licence compatibility flags a known conflict fixture", () => {
  const r = checkLicences(
    [
      { id: "wiki", license: "CC-BY-4.0" },
      { id: "news-nc", license: "CC-BY-NC-4.0" },
      { id: "scraped" },
      { id: "llama-base", license: "llama3-community", kind: "base" },
      { id: "gpl-code", license: "GPL-3.0" },
    ],
    { license: "Apache-2.0", commercialUse: true },
  );
  expect(r.ok).toBe(false);
  const by = Object.fromEntries(r.findings.map((f) => [f.source, f.level]));
  expect(by).toEqual({ wiki: "ok", "news-nc": "block", scraped: "block", "llama-base": "warn", "gpl-code": "warn" });
  expect(
    checkLicences(
      [
        { id: "wiki", license: "CC-BY-4.0" },
        { id: "news-nc", license: "CC-BY-NC-4.0" },
      ],
      { license: "CC-BY-NC-4.0", commercialUse: false },
    ).ok,
  ).toBe(true);
});

test("release gate: stable needs every gate, card without gaps and licence check", () => {
  const rel: ReleaseRecord = { ref: "r1", type: "stable", version: "1.0.0", gatesPassed: ["evals", "safety"], licences: { ok: true } };
  expect(releaseBlockers(rel)).toEqual(expect.arrayContaining(["gate not passed: culture", "gate not passed: regression", "model card missing"]));
  const ok = { ...rel, gatesPassed: ["evals", "safety", "culture", "regression"], card: { gaps: [] } };
  expect(releaseBlockers(ok)).toEqual([]);
  expect(releaseBlockers({ ...ok, card: { gaps: ["safety"] } })[0]).toContain("model card has gaps");
  expect(releaseBlockers({ ...rel, type: "nightly", gatesPassed: [] })).toEqual([]); // labelled experimental, no promises
});
