# Drill scenario authoring guide
> Draft. Schema version 1 (`SCHEMA_VERSION`). Portuguese: `AUTHORING.pt-BR.md` (same section numbers, checked by a test).

## 1. What a drill is
A deterministic rehearsal of an attack (or a harmless look-alike) on a virtual clock. The rules and responses in `src/identity/abuse` run on the events; the runner scores detection, containment and collateral damage. Every attack needs a benign twin so we measure false positives too.

## 2. Start from a threat description
One paragraph: who attacks, with what goal, what normal behaviour looks like it. Example: "A sponsor invites 40 people who all run on one machine and do nothing, within ten minutes; a school class also joins quickly through one router."

## 3. Scaffold
`bun packages/server/src/cli.ts drill new burst-one-box --kind attack` prints a template (schema version 1), to paste in `CATALOG`:
```
{ id: "burst-one-box", version: 1, title: "TODO English title", titlePt: "TODO título em português", twin: "TODO-benign-twin-id", covers: ["TODO-rule-id"], kind: "attack", params: { n: 10 },
```
Fill: neutral subject names (never `attacker1`: the rules must not be able to read the answer), `labels` for every actor, `build` using only the given `r()`, `expect`, honest `gaps`.

## 4. Labels and the benign twin
Label every actor `honest | attacker | victim | benign-anomaly`. The twin is a benign scenario that looks similar (`benign-school-hour` for a burst of invites); it must stay at friction or below.

## 5. Thresholds
Pick them from the playbook timers (`docs/response/PLAYBOOK.md`), not from what the current code happens to do. `containWithinMs`, `minRecall`, `maxCollateral`, `containLevel` (friction for mild patterns, capacity default), `protect` when the goal is shielding a victim. A loose threshold needs a sentence in `gaps`.

## 6. Validate, explain, run
`drill validate <id>` (mechanical checks A1..H1: schema version, duplicate ids, non-determinism, missing labels, label leakage, PII-looking data, missing twin, loose thresholds, missing PT/EN), `drill explain <id>` (what it asserts, in words), `drill run --scenario <id> --seeds 1,2,3`.

## 7. Worked example (blank to passing)
Threat above -> `drill new burst-one-box` -> `build`: 40 `invite.accept` events from sponsor `s1` at one `fp` with 2 s spacing, labels `{ s1: "attacker", ...honest }`, `twin: "benign-school-hour"`, `covers: ["sybilCluster","burst"]`, `expect: { rules: ["sybilCluster"], containWithinMs: 2*H, minRecall: 1, maxCollateral: 0 }` -> `validate` reports C2 if the sponsor was named `attacker1`, B2 if it used `Math.random()` -> fixed -> `run` grades pass (contained at the first checkpoint). From a post-incident review: "invites accepted within seconds of creation" becomes a new scenario with `build` generating accepts 1 s after creates, twin = "benign automation: a lab script creating and accepting invites for its own machines", and a rule proposal.

## 8. Changing the format
Bump `SCHEMA_VERSION` and add a migration note in this guide in the same PR; the validator reports A1 for scenarios on an older schema.
