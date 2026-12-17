import { expect, test } from "bun:test";
import { checkLicences, DataRights, releaseBlockers, type ReleaseRecord } from "./index.ts";

test("licence compatibility flags a known conflict fixture", () => {
  const r = checkLicences([{ id: "wiki", license: "CC-BY-4.0" }, { id: "news-nc", license: "CC-BY-NC-4.0" }, { id: "scraped" }, { id: "llama-base", license: "llama3-community", kind: "base" }, { id: "gpl-code", license: "GPL-3.0" }], { license: "Apache-2.0", commercialUse: true });
  expect(r.ok).toBe(false);
  const by = Object.fromEntries(r.findings.map((f) => [f.source, f.level]));
  expect(by).toEqual({ wiki: "ok", "news-nc": "block", scraped: "block", "llama-base": "warn", "gpl-code": "warn" });
  expect(checkLicences([{ id: "wiki", license: "CC-BY-4.0" }, { id: "news-nc", license: "CC-BY-NC-4.0" }], { license: "CC-BY-NC-4.0", commercialUse: false }).ok).toBe(true);
});

test("release gate: stable needs every gate, card without gaps and licence check", () => {
  const rel: ReleaseRecord = { ref: "r1", type: "stable", version: "1.0.0", gatesPassed: ["evals", "safety"], licences: { ok: true } };
  expect(releaseBlockers(rel)).toEqual(expect.arrayContaining(["gate not passed: culture", "gate not passed: regression", "model card missing"]));
  const ok = { ...rel, gatesPassed: ["evals", "safety", "culture", "regression"], card: { gaps: [] } };
  expect(releaseBlockers(ok)).toEqual([]);
  expect(releaseBlockers({ ...ok, card: { gaps: ["safety"] } })[0]).toContain("model card has gaps");
  expect(releaseBlockers({ ...rel, type: "nightly", gatesPassed: [] })).toEqual([]); // labelled experimental, no promises
});

test("deletion request marks affected mixtures and checkpoints; SLA, hashed subject", () => {
  let t = 0; const dr = new DataRights(() => t);
  const req = dr.receive("delete", "maria@example.com", [{ source: "forum-dump" }]);
  expect(JSON.stringify(dr.items)).not.toContain("maria"); // the queue keeps no personal identifier
  dr.assess(req.id, { "ptbr-main": ["wiki", "forum-dump"], "code-only": ["stack"] }, [{ ref: "ck1", mixture: "ptbr-main" }, { ref: "ad1", mixture: "ptbr-main", adapter: true }, { ref: "ck2", mixture: "code-only" }]);
  expect(req.affected!.mixtures).toEqual(["ptbr-main"]);
  expect(req.affected!.checkpoints.map((c) => c.ref)).toEqual(["ck1", "ad1"]);
  expect(req.affected!.checkpoints[1]!.action).toContain("adapter");
  expect(req.affected!.checkpoints[0]!.action).toContain("limitation");
  t += 16 * 86_400_000;
  expect(dr.overdue().length).toBe(1);
  dr.close(req.id, "done", "retrained");
  expect(dr.overdue().length).toBe(0);
  expect(dr.counts()).toEqual({ "delete:done": 1 });
});
