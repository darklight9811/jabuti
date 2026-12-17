# reputation (algorithm `rep/1`)
A pure function of an evidence ledger: `profile(evidence, node, since, now)`. Same ledger + same policy = same numbers, for anyone.

**Dimensions**: training, reliability, aggregation, relay, data, review, conduct. Each has its own score (Beta posterior mean, conservative lower bound `lo`, upper `hi`), effective weight, verified weight, excused count.

**Formulas**: `alpha = 1 + sum(w*d over ok)`, `beta = 1 + sum(w*d*m over failures)`; decay `d = 0.5^(age/halfLife)` (14 to 180 days by dimension); `w = difficulty * (verified ? 1 : 0.25)`, with unverified peer evidence capped per counterparty (`pairCap = 3`); `m = 4` for **verified** failures only (slow to gain, fast to lose; nobody can amplify an accusation they cannot prove). Privilege uses `lo`: the prior Beta(1,1) gives a newcomer a wide interval and a low bound.

**Gates** (`qualifies`): relay, orchestrate and invite need a lower bound, an amount of independently verified evidence, identity age, and no bad conduct; nodes are on probation until enough evidence and age. Capabilities are re-evaluated on every recompute, so a collapse removes them. Reputation is an input: roles and quorum (#41/#42) still decide.

**Network faults** (`networkFault: true` on a failure) are excused, not counted, so poor links are not punished; the caller sets the flag from simulator-calibrated baselines (#48).

**Bounded uses**: `aggregationWeight` in [0.5, 1.5] (a node cannot dominate a round), `verifyRate` never below 5% (trust-then-betray is still caught), `sponsorCredit` capped, `tier` is the only public view (new / established / trusted / flagged); `explain` replays the ledger ("why did my score change").

**Threat model**: farming (verified weight needs independent verifiers; peer accepts saturate at the cap), Sybil ring (`suspectedRings` + zero verified weight = no privilege), betray-after-trust (4x failure weight, test shows capability lost within 4 rounds), false accusation (unverified, capped: bounded drop), griefing by sponsors (credit capped; sanctions go through appeals #55), collusion between a verifier and a node: out of scope of the score, handled by random verifier assignment in the trust layer.

**Measured**: 50k evidence records, 1,000 profiles, in a few tens of ms (test asserts under 2 s).

**Studio**: `POST /api/reputation/evidence` (roots/verifiers only), `GET /api/reputation/profile?node=`, `GET /api/reputation/explain?node=&dim=`. Not built: profile UI, admin leaderboard, threshold editor with simulation preview, signed snapshots, shadow-run migration for algorithm changes (the `ALGO` string is where it would hook in). The ledger is in memory in the studio.
