# root
The public face of the network is a **distribution-only root**: it never sees gradients, trains, or holds a model.

- `startRootLite` (`bun packages/server/src/cli.ts root --port 8080`): routes are an explicit table (`/directory`, `/policy`, `/audit`, `/job`, `/challenge`, `/login`, `/join`, `/manifest`, `/releases`). There is no catch-all, so `/push`, `/weights`, `/api/*`, `/ws`, chunk bulk are 404 by construction (tested). Bulk bytes come from seeders/chunks, the root serves hashes.
- **Delegated aggregators ('abstractors')**: a contributor with the `orchestrate` capability (granted/revoked by a root in the studio, `Registry.grant/ungrant`) can accept sub-contributors and run an `Aggregator` for its subtree. Without it `reparent` under it is refused; revoking it re-parents or freezes the children per `policy.onRevoke`. Spot-checking abstractors = the robust aggregators and duplicate-shard checks already in `distributed`.
- **Failover**: `failoverLink([abstractor, sibling, root])` moves a worker to the next link when pushes fail, re-joins and remaps the worker id. Tested with a home abstractor that drops mid-run; the root finishes all steps.
- **Publication pipeline** (`Pipeline`): candidate -> evaluated -> gated (safety gate / regression) -> signed -> published. Only published, signed entries are served by `/manifest`; `verifyOfficial` checks publisher and signature, so tampering fails. With a quorum (k>1) signing needs an approved `checkpoint.publish` proposal. The root verifies by hash and gates; it does not redo the work. Studio: pipeline panel.
- **Jobs**: `signJob`/`acceptJob`: declarative `JobConfig` signed by the root, hash-pinnable by the contributor; unsigned, tampered or foreign-signed jobs are refused. No code is distributed or executed (ponytail: if code distribution is ever needed it needs pinned hashes + a sandbox, like `evals/sandbox.ts` but stronger).
- **Offline root**: official manifests are small signed JSON; contributors cache them and peers keep seeding, so publication consumption survives a brief outage. Publishing needs the root.

## Budget and cost (issue 46)
**What the root serves** (per node): login (2 small POSTs), directory deltas (`?since=<version>`, paginated), manifest fetches (immutable, ETag/304, `cache-control: immutable`), invites, audit pages. **What it never carries**: gradients, deltas, chunk bulk, relayed training traffic (no such routes; tested).

**Enforcement** (`budget.ts`): token bucket per authenticated node, one shared pool for all anonymous callers (a flood cannot starve known nodes), in-flight cap (503 + retry-after), daily byte budget (when spent only cacheable answers), tree fan-out caps (`quotas.*.maxChildren`), and a degraded read-only mode that serves cached manifests/directory and refuses writes (studio-controlled). `jitterMs(nodeId, window)` staggers release polling; peers propagate manifests so `peerShare` of fetches never reach the root.

**Measured** with `bun packages/server/src/cli.ts root-load --rounds 100,1000,10000` (in-process load generator incl. its own signing, so these are upper bounds on the root's CPU; one release + 3 directory polls + login per node; Windows laptop, Bun 1.4):

| nodes | requests | CPU ms/request | RAM (RSS) | p99 latency | steady bytes | release-day bytes (1st fetch + 304 recheck) |
|---|---|---|---|---|---|---|
| 100 | 700 | 0.07 | 51 MB | 0.3 ms | 139 KB | 30 KB |
| 1,000 | 7,000 | 0.09 | 59 MB | 0.3 ms | 1.4 MB | 301 KB |
| 10,000 | 70,000 | 0.23 | 161 MB | 0.7 ms | 14 MB | 3.0 MB |

Release day costs about 300 bytes per node because the recheck is a 304 and manifests are tiny; a whole 10,000-node network downloads 3 MB from the root no matter how big the model is. `estimate()` (studio "Root cost", `POST /api/root/estimate`) predicts req/s, bytes/day, TB/month, cores, RAM and monthly cost on two VPS profiles using `COEF` (0.25 ms CPU/request, 60 MB base + 4 KB/node), which agrees with the table within the measurement noise. `budgetCheck` (used by `root-load` and the test) fails when per-request CPU, RAM/node, p99 or errors exceed the limits, which is the CI regression gate.

Limits: the load generator is in-process (no TLS, no real sockets), the 10,000-node run is a manual command rather than part of `bun test` (the test runs 100 and 300), and the CDN origin / signed-URL seeding is documented but not built.
