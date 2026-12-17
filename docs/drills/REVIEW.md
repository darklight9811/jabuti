# Drill review checklist (v1.0.0)
> Draft. Linked from AUTHORING.md. Automated items run with `bun packages/server/src/cli.ts drill review <id>`; blockers prevent merge, waivers are recorded, expire and are reported. Portuguese: REVIEW.pt-BR.md.

| id | severity | method | criteria |
|---|---|---|---|
| **A1** Schema version current | blocker | auto | scenario.version equals SCHEMA_VERSION |
| **A2** Kebab-case id | minor | auto | /^[a-z][a-z0-9-]*$/ |
| **B1** Unique id | blocker | auto | no other scenario has this id |
| **B2** Deterministic | blocker | auto | same seed, same events |
| **B3** Builds without errors | blocker | auto | build() does not throw |
| **C1** Ground-truth labels | blocker | auto | attackers/victims/benign anomalies are labelled |
| **C2** No label leakage | blocker | auto | identifiers do not reveal the answer |
| **C3** Benign twin | blocker | auto | attack has an existing benign twin |
| **D1** Thresholds justified | major | auto | loose thresholds explained in gaps |
| **D2** Targets stated | major | auto | containment deadline and rules named |
| **D3** Benign ceiling stated | major | auto | benign scenario names the highest acceptable level |
| **F1** No real personal data | blocker | auto | no emails, CPF, phones |
| **G1** PT and EN text | major | auto | both titles present |
| **H1** Covers listed | minor | auto | rules/runbooks in covers |
| **E1** Realistic attacker | major | manual | behaviour matches the threat description; skill and patience plausible |
| **E2** Plausible benign twin | major | manual | the twin is something that really happens |
| **I1** Gaps are honest | minor | manual | gaps names what reality has that the simulation lacks |

## Workflow
Author never reviews or waives own scenario. Tier 1-2: one reviewer; **Tier 3** (adaptive, combined, key-compromise: outcomes that could justify sanction policy): two reviewers (four-eyes). Manual items E1, E2 need a reviewer's explicit yes. Waivers: reason required, 30 days by default, listed in the report. Flaky scenarios are quarantined automatically (`quarantine()`), removed from the blocking suite and listed until fixed.

## Changelog
- 1.0.0: initial checklist (14 automated, 3 manual items).

## Dry run
sybil-mint-500, slow-drip, vouching-ring, queue-flood, benign-lab-batch and benign-household pass the automated items (test). Finding that refined the checklist: validators initially flagged timestamps as phone numbers (F1), fixed. The adaptive-attacker scenario does not exist yet, so the adaptive dry run is pending.
