# distributed
Data-parallel training across processes/machines.
- `Coordinator`: owns weights + optimizer (transport-agnostic `join`/`push`).
- `Strategy`: how grads become updates (`sync`: barrier + average, drops silent workers).
- `Link`: worker-side transport. HTTP (`serveHttp`/`httpLink`) and WebSocket (`serveWs`/`wsLink`, binary frames). `connect(url)` picks one. `httpHandler`/`wsRoutes` mount into any Bun.serve.
- Strategies: `sync` (barrier + average) and `asynchronous` (apply on arrival, drop grads staler than `maxStale`).
- `runWorker(link)`: grads on its own data shard (seed = shard), push, adopt weights.
Workers load data locally, so folder paths in the job must exist on each worker.

**Cheaper communication (PR 18):** `job.codec` picks what crosses the wire: `f32`, `int8` (per-256-block scale, ~3.9x smaller), `topk:f` / `topk8:f` (keep fraction f by magnitude, optionally int8 values). Lossy codecs go through error feedback (`Compressor`), so dropped mass is re-sent later. `job.diloco = {localSteps, outerLr, outerMomentum}` makes workers train H local AdamW steps and send the weight delta; the coordinator applies it with Nesterov SGD (`steps` then counts rounds). Downlink weights are still f32 (follow-up).

**Trust (PR 20):**
- `job.aggregator`: `mean` (default), `median`, `trimmed:f`, `krum`, or `plain` (no screening: the undefended baseline). Before aggregating, `screen` throws out non-finite updates, replica mismatches and (with ≥3 updates) outliers far from the coordinate-wise median.
- `job.replicas = 2`: each shard is computed by two workers and compared; the one farther from the crowd loses, and with nobody to tell them apart both go. Costs that much compute. Replicas must start together (a late joiner's data stream is offset, which looks like a mismatch).
- `Aggregator`: a node that looks like a coordinator to its children and like one worker to its parent. It screens/aggregates its group and pushes one update up, so the root's fan-in is the number of aggregators and a cheater must fool a local group first.
- `Book` + `Ledger`: per-worker used/rejected counts with a reputation score, and an Ed25519-signed, hash-chained ledger line per update (accepted, rejected + reason, sha256 of the new weights). `verifyLedger(entries, publicKey)` catches edits, deletions and wrong keys.
Limits: reputation is displayed, not yet used to exclude workers; the outlier test is a heuristic (a patient attacker staying inside the crowd gets through, the robust aggregator bounds the damage); the ledger proves what the coordinator recorded, not that it recorded honestly.
