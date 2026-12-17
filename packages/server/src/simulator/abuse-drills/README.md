# abuse drills
Deterministic, seeded rehearsals of invite/admission abuse on a virtual clock, scored against the rules in `src/identity/abuse` and the response ladder. `bun packages/server/src/cli.ts drill list|run|report [--scenario ids] [--seeds 1,2,3] [--lang pt]` (exit 1 on any failing drill, for CI); studio: `GET /api/drills`, `POST /api/drills/run`.

## Scenario format (`Scenario`, version 1)
`id`, `kind` (attack | benign), `params` (overridable), `labels(params)` ground truth by subject (honest | attacker | victim | benign-anomaly), `build(rng, params)` -> events (+ shared networks / capacity context), `expect` (rules that must fire, containment deadline, minimum recall, maximum collateral, containment level, `protect` for victim-protecting responses, benign maximum level) and `gaps` (what reality has that the scenario does not).
**Determinism**: all randomness comes from `rng(seed)`; events are sorted before replay; the same seed gives identical metrics (test). **Adding a scenario**: append to `CATALOG` with labels for every actor, a benign twin if the attack resembles legitimate behaviour, and honest `gaps`.

## Implemented catalog
Attacks: sybil-mint-500 (1), slow-drip (2), vouching-ring (3), leaked-invite (4), probation-evasion (6), queue-flood (8), griefing (9), false-report-flood (10). Benign (13): lab batch, school hour, household, mobile CGNAT, flash crowd. **Not built yet**: sponsor key compromise (5, needs the quorum/rotation flow in the loop), escalation chain (7), network-wide flood with safe mode (11), adaptive attacker (12), responder failure modes (14), combined chaos (15), outage/relay fault injection, vacation-sponsor and company-rollout benign cases.

## Scoring
Per run: precision, recall, false-positive rate (honest subjects acted on), time to detect and to contain (from the first malicious event, at checkpoint resolution), collateral (honest subjects at `capacity` or above), highest level reached by benign groups, grade (pass / warn / fail; collateral, benign over-reaction and a missing rule are failures). Not built: fairness disparity across honest-group types, recovery time after false positives, system-load metrics, trend storage.

## Regression and CI
`compare(baseline, now)` lists degraded scenarios and which rules changed (test weakens `sybilCluster` and only the dependent scenario regresses); `shadowReport(candidateRules)` shows what a candidate ruleset would change without enforcing. The suite for one seed runs in a few seconds; property test over random seeds asserts no honest group is acted on at `capacity` or above. Nightly 20-seed runs and stored baselines are a CI configuration, not built; the committed baseline is `docs/drills/baseline.md`.

## Game days, replay of real incidents
Not built (live responder mode in the studio, hidden labels, facilitator view). The case tooling they will drive exists (`identity/abuse/cases.ts`).

## Known gaps between simulation and reality
Real attackers adapt to published rules; labels here are perfect; devices and networks are caricatures (few devices, one NAT); human responders are not in the loop; load on root-lite is not measured here (see `src/root`).

## Authoring (issue 64)
Guide: `docs/drills/AUTHORING.md` / `AUTHORING.pt-BR.md` (parity checked). CLI: `drill new <id> [--kind benign]`, `drill validate [id]` (A1..H1 mechanical checks, exit 1 on errors), `drill explain [id]`, `drill lint-docs`. Not built: studio editor, the usability check with three authors, a `convert from post-incident review` command (the guide shows the manual path), schema-version CI check beyond the validator's A1.
