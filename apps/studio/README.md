# studio
Web UI for the jabuti model server. TanStack Start (client-rendered), Router, Query (server state), DB (`sources` and `mixtures` collections with optimistic edits written back to the workspace), Table, Charts; arktype validates every API response and the training form.

```
bun run serve     # model server on :3000 (repo root)
bun run studio    # this app on :3001; first run asks for the model server URL (onboarding), stored in localStorage
```

The overview, the sign-up box and Settings link to the [community statistics](../../README.md#-community-statistics).

Pages: overview, data (sources, mixtures, language targets), tokenizers (compare, train BPE), training (cost/privacy/robustness levers), evaluation (leaderboard, base comparison, safety gate, red-team console, rating queue), performance (live phases, kernel and WebGPU benchmarks), generate, models and chunks (import, adapters, quantize, publish/fetch), network (simulator, NAT, root cost), gossip, trust and ledger, identity (nodes, quorum, release pipeline, sponsorship, onboarding), governance, annotation, abuse drills.

There is no login: every node that can reach the model server is trusted.
Dropped from the old UI: the EN/PT sidebar toggle and wizard (they only set a label).
