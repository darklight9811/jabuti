# privacy
- **Clipping + DP noise** (`job.privacy = {clip, noise, expected, maxEpsilon}`): each worker clips its update to L2 `clip` and adds its 1/sqrt(expected) share of Gaussian noise (OS CSPRNG), so the sum carries N(0, (noise*clip)^2). The coordinator composes every round in a Renyi-DP accountant (`epsilon`, delta 1e-5) using the noise actually present (fewer workers than `expected` = less noise = higher epsilon). `maxEpsilon` stops training when the budget runs out. Guarantee is user-level (one worker's contribution), no subsampling amplification claimed.
- **Secure aggregation** (`privacy.secure`): workers agree pairwise secrets by ECDH (P-256); each adds +mask for peers after it, -mask for peers before it (SHA-256 counter-mode streams) to its fixed-point update. Masks cancel mod 2^32 in the sum, so the coordinator learns only the sum. The roster freezes at a step's first push; late joiners sit the round out; a masked-against-old-roster push is bounced; a dropout after masking restarts the round without it under a fresh epoch (fresh masks).
Limits: the coordinator relays public keys unauthenticated (a malicious coordinator could substitute them; needs signed keys/PKI); no secret-sharing recovery, so a dropout costs a round; clipping is not verified (a cheating worker can skip it, no range proofs); secure sum cannot be combined with robust screening or aggregator trees (nothing individual to inspect); needs >= 2 workers (3+ for meaningful hiding); DP noise and replicas do not combine.

## Utility vs privacy, measured (issue 25)
`demoJob` (a 1-layer, 16-wide byte model on a repeating string), 4 workers, 40 rounds, `clip` 1, `expected` 4, delta 1e-5, mean final loss over 3 seeds (the starting loss is about 5.56 = ln 256):

| noise multiplier z | final loss | epsilon |
|---|---|---|
| 0 (clipping only) | 2.00 | none (no noise, no guarantee) |
| 0.3 | 4.12 | 324 |
| 1 | 4.89 | 50 |
| 3 | 5.24 | 12.4 |

Reading it: on a model this small and a batch this tiny, any real noise costs most of the learning, and the budget is still large because every round counts as touching all the data once (no subsampling amplification is claimed). A meaningful guarantee (epsilon near 1 to 8) needs many more participants per round, so the noise each update carries can shrink, plus bigger models and more data per update. Treat these numbers as the shape of the tradeoff, not as a recommendation. Reproduce with `simulate({ job: demoJob({ steps: 40, seed, privacy: { clip: 1, noise, expected: 4 } }), peers: 4 x peer() })`.

**Accountant check**: `epsilon()` searches a fixed grid of Renyi orders. `privacy.test.ts` compares it with the closed-form optimum of the same bound over continuous orders, epsilon* = T/(2 z^2) + 2 sqrt(T ln(1/delta) / (2 z^2)) (it can only be at or above it, and the grid keeps it within 2%).
