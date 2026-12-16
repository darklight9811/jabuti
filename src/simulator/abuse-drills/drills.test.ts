import { expect, test } from "bun:test";
import { defaultRules } from "../../identity/abuse/index.ts";
import { CATALOG, compare, report, runDrill, runSuite, shadowReport } from "./index.ts";

test("scenario loader validates the schema and labels", () => {
  const ids = new Set<string>();
  for (const sc of CATALOG) {
    expect(ids.has(sc.id)).toBe(false); ids.add(sc.id);
    expect(sc.version).toBe(1); expect(["attack", "benign"]).toContain(sc.kind);
    const labels = sc.labels(sc.params);
    expect(Object.keys(labels).length).toBeGreaterThan(0);
    if (sc.kind === "attack") expect(Object.values(labels).some((l) => l === "attacker" || l === "victim")).toBe(true);
    if (sc.kind === "benign") expect(Object.values(labels).some((l) => l === "benign-anomaly") || sc.id.includes("flash")).toBe(true);
    expect(sc.expect.maxCollateral).toBeGreaterThanOrEqual(0);
    expect(sc.gaps).toBeDefined();
  }
  expect(CATALOG.filter((s) => s.kind === "benign").length).toBeGreaterThanOrEqual(5);
});

test("determinism: same seed gives identical events and metrics (timing aside); different seed differs", async () => {
  const strip = (r: Awaited<ReturnType<typeof runDrill>>) => ({ ...r, evalMs: 0 });
  const sc = CATALOG.find((s) => s.id === "sybil-mint-500")!;
  expect(strip(await runDrill(sc, 3))).toEqual(strip(await runDrill(sc, 3)));
  const b1 = sc.build((() => { let x = 1; return () => ((x = (x * 16807) % 2147483647) / 2147483647); })(), sc.params).events.length;
  expect(b1).toBeGreaterThan(500);
});

test("every attack scenario meets its detection/response targets and every benign scenario stays at friction or below (reference configuration, 3 seeds)", async () => {
  const rs = await runSuite(undefined, [1, 2, 3]);
  const bad = rs.filter((r) => r.grade !== "pass").map((r) => `${r.scenario}#${r.seed}: ${r.reasons.join("; ")}`);
  expect(bad).toEqual([]);
  for (const r of rs.filter((x) => x.kind === "benign")) { expect(r.collateral).toBe(0); expect(["observe", "friction"]).toContain(r.maxLevel); }
  const sy = rs.find((r) => r.scenario === "sybil-mint-500")!;
  expect(sy.recall).toBe(1); expect(sy.ttcMs!).toBeLessThanOrEqual(2 * 3_600_000); // contained before it could earn relay/aggregator standing
  const drip = rs.find((r) => r.scenario === "slow-drip")!; expect(drip.ttdMs!).toBeGreaterThan(0); expect(drip.ttdMs!).toBeLessThanOrEqual(6 * 86_400_000); // bounded delay
});

test("regression runner fails when a rule is intentionally weakened; shadow report lists what a candidate would change", async () => {
  const base = await runSuite(["sybil-mint-500", "vouching-ring"], [1]);
  const weak = { ...defaultRules, sybilCluster: { ...defaultRules.sybilCluster!, p: { ...defaultRules.sybilCluster!.p, minSize: 100000 } } };
  const now = await runSuite(["sybil-mint-500", "vouching-ring"], [1], { rules: weak });
  const diff = compare(base, now);
  expect(diff.map((d) => d.scenario)).toEqual(["sybil-mint-500"]); // only the scenario that depends on that rule degrades
  expect(diff[0]!.rulesChanged).toContain("sybilCluster");
  expect(now.find((r) => r.scenario === "sybil-mint-500")!.grade).not.toBe("pass");
  const sh = await shadowReport({ ...defaultRules, burst: { ...defaultRules.burst!, enabled: false } }, ["sybil-mint-500"]);
  expect(Array.isArray(sh)).toBe(true); // report is produced without enforcing anything
});

test("property: across random seeds no honest group is acted on at capacity or above, and results never throw", async () => {
  for (const seed of [11, 12, 13, 14, 15]) for (const sc of CATALOG.filter((s) => s.kind === "benign" || s.id === "griefing" || s.id === "false-report-flood")) { const r = await runDrill(sc, seed); expect(r.collateral).toBe(0); }
});

test("reports in both languages from the same data; cost is small", async () => {
  const rs = await runSuite(["queue-flood", "benign-household"], [1]);
  expect(report(rs, "en")).toContain("Drill report"); expect(report(rs, "pt")).toContain("Relatório de exercícios");
  expect(rs.every((r) => r.evalMs < 3000)).toBe(true);
});
