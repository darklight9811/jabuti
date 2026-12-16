import { CATALOG, SCHEMA_VERSION, type Scenario } from "./index.ts";

export interface Issue { id: string; level: "error" | "warn"; msg: string }
const PII = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b|[\w.+-]+@[\w-]+\.[\w.]+|\(\d{2}\)\s?9?\d{4}-\d{4}|\+55\s?\d{2}\s?9?\d{4}-?\d{4}/;
const LEAK = /attacker|attack|malicious|sybil|honest|benign|evil|bad-?actor/i;
/** The mistakes the guide warns about, caught mechanically. Review items (#66) wrap these. */
export const validate = (sc: Scenario, catalog: Scenario[] = CATALOG): Issue[] => {
  const out: Issue[] = [], e = (id: string, msg: string, level: Issue["level"] = "error") => out.push({ id, level, msg });
  if (sc.version !== SCHEMA_VERSION) e("A1", `schema version ${sc.version} != ${SCHEMA_VERSION}: migrate (see the guide)`);
  if (!/^[a-z][a-z0-9-]*$/.test(sc.id)) e("A2", "id must be kebab-case");
  if (catalog.filter((x) => x.id === sc.id).length > 1) e("B1", "duplicate scenario id");
  const rng1 = () => { let x = 7; return () => ((x = (x * 16807) % 2147483647) / 2147483647); };
  let first: ReturnType<Scenario["build"]> | undefined;
  try { first = sc.build(rng1(), sc.params); const again = sc.build(rng1(), sc.params); if (JSON.stringify(first.events) !== JSON.stringify(again.events)) e("B2", "non-deterministic: same seed produced different events (use only the given rng, no Date.now/Math.random)"); } catch (x) { e("B3", `build throws: ${(x as Error).message}`); }
  const labels = sc.labels(sc.params), vals = Object.values(labels);
  if (!vals.length) e("C1", "no ground-truth labels");
  if (sc.kind === "attack" && !vals.includes("attacker") && !vals.includes("victim")) e("C1", "attack scenario without a labelled attacker or victim");
  if (sc.kind === "benign" && !vals.includes("benign-anomaly") && !/flash|crowd/.test(sc.id)) e("C1", "benign scenario without a labelled benign anomaly");
  if (first) { const ids = new Set<string>(); for (const ev of first.events) for (const k of ["sponsor", "invitee", "node", "invite", "fp", "net"] as const) { const v = (ev as unknown as Record<string, string>)[k]; if (typeof v === "string") ids.add(v); } if ([...ids].some((i) => LEAK.test(i))) e("C2", `identifiers reveal the label: ${[...ids].filter((i) => LEAK.test(i)).slice(0, 3).join(", ")} (use neutral names: the rules must not be able to read the answer)`); if (PII.test(JSON.stringify(first.events))) e("F1", "event data looks like real personal data (email, CPF, phone)"); }
  if (sc.kind === "attack") { const twin = sc.twin && catalog.find((x) => x.id === sc.twin); if (!sc.twin) e("C3", "attack scenario without a benign twin (`twin`)"); else if (!twin || twin.kind !== "benign") e("C3", `twin "${sc.twin}" is not a benign scenario in the catalog`); }
  const x = sc.expect;
  if (sc.kind === "attack") { if (x.minRecall !== undefined && x.minRecall < 0.5 && !sc.gaps) e("D1", "minRecall below 0.5 needs a justification in `gaps`"); if (x.containWithinMs === undefined) e("D2", "attack scenario without a containment deadline"); else if (x.containWithinMs > 30 * 86_400_000) e("D1", "containment deadline longer than 30 days is not a target"); if (!x.rules?.length) e("D2", "attack scenario must name the rules that should fire", "warn"); }
  if (x.maxCollateral > 2 && !sc.gaps) e("D1", "loose collateral threshold without justification");
  if (sc.kind === "benign" && !x.maxLevel) e("D3", "benign scenario must state the highest acceptable response level");
  if (!sc.titlePt) e("G1", "missing Portuguese title"); if (!sc.title) e("G1", "missing English title");
  if (!sc.covers?.length) e("H1", "no rules/runbooks listed in `covers`", "warn");
  return out;
};
export const explain = (sc: Scenario) => {
  const x = sc.expect, labels = sc.labels(sc.params), by = (l: string) => Object.entries(labels).filter(([, v]) => v === l).map(([k]) => k);
  return [`${sc.id} (${sc.kind}): ${sc.title} / ${sc.titlePt ?? "?"}`, `parameters: ${JSON.stringify(sc.params)}`, `labels: ${by("attacker").length} attacker, ${by("victim").length} victim, ${by("benign-anomaly").length} benign anomaly, ${by("honest").length} honest`,
    sc.kind === "attack" ? `asserts: rules ${(x.rules ?? []).join(", ")} fire; contained (level ${x.containLevel ?? "capacity"}${x.protect ? ", protect the victim" : ""}) within ${((x.containWithinMs ?? 0) / 3_600_000).toFixed(1)} h; recall >= ${x.minRecall ?? 0}; collateral <= ${x.maxCollateral}` : `asserts: nobody above "${x.maxLevel}"; collateral <= ${x.maxCollateral}`,
    `benign twin: ${sc.twin ?? "-"}; covers: ${(sc.covers ?? []).join(", ")}`, `known gaps: ${sc.gaps || "(none stated)"}`].join("\n");
};
/** Starting point for a new scenario: it validates on its first run apart from the TODOs. */
export const scaffold = (id: string, kind: "attack" | "benign") => `// TODO: add to CATALOG in src/simulator/abuse-drills/index.ts
{ id: "${id}", version: 1, title: "TODO English title", titlePt: "TODO título em português", ${kind === "attack" ? `twin: "TODO-benign-twin-id", ` : ""}covers: ["TODO-rule-id"], kind: "${kind}", params: { n: 10 },
  labels: (p) => ({ ...honestLabels(), ${kind === "attack" ? `x0: "attacker"` : `group: "benign-anomaly"`} }), // neutral subject names: never put the label in the name
  build: (r, p) => ({ events: [...honestSponsors(r), ...Array.from({ length: p.n! }, (_, i) => a(i, T0 + i * 1000, "x0"))] }), // only use r() for randomness
  expect: ${kind === "attack" ? `{ rules: ["TODO-rule-id"], containWithinMs: 2 * H, minRecall: 1, maxCollateral: 0 }` : `{ maxCollateral: 0, maxLevel: "friction" }`},
  gaps: "TODO: what real life has that this does not" },
`;
/** EN/PT parity of the guide: same section ids in both files. */
export const lintDocs = (en: string, pt: string) => { const h = (s: string) => [...s.matchAll(/^#{2,3} (\d+(?:\.\d+)?)\./gm)].map((m) => m[1]); const a = h(en), b = h(pt); return { ok: JSON.stringify(a) === JSON.stringify(b) && a.length > 0, en: a, pt: b }; };
