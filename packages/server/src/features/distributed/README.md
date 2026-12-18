# distributed
Data-parallel training across processes/machines.
- `Coordinator`: owns weights + optimizer (transport-agnostic `join`/`push`).
- `Strategy`: how grads become updates (`sync`: barrier + average, drops silent workers).
- `Link`: worker-side transport. HTTP (`serveHttp`/`httpLink`) and WebSocket (`serveWs`/`wsLink`, binary frames). `connect(url)` picks one. `httpHandler`/`wsRoutes` mount into any Bun.serve.
- Strategies: `sync` (barrier + average) and `asynchronous` (apply on arrival, drop grads staler than `maxStale`).
- `runWorker(link)`: grads on its own data shard (seed = shard), push, adopt weights.
Workers load data locally, so for `coordinate` jobs folder paths must exist on each worker. Runs started through the server are joinable from anywhere: `job.share` holds chunk-store refs of the data, base, teacher and tokenizers, and a worker joining from outside fetches them by hash (`app/share.ts`). With `cleanData` the shared files are a rewritten copy: deletion list, PII and paragraph dedup applied (`datasets/io/clean.ts`).

**Cheaper communication (PR 18):** `job.codec` picks what crosses the wire: `f32`, `int8` (per-256-block scale, ~3.9x smaller), `topk:f` / `topk8:f` (keep fraction f by magnitude, optionally int8 values). Lossy codecs go through error feedback (`Compressor`), so dropped mass is re-sent later. `job.diloco = {localSteps, outerLr, outerMomentum}` makes workers train H local AdamW steps and send the weight delta; the coordinator applies it with Nesterov SGD (`steps` then counts rounds). Downlink weights are still f32 (follow-up).

**Aggregation:** every node is trusted, so each round is the plain mean of every worker's update (`sync`) or applied as it arrives (`asynchronous`). There is no screening, replica cross-checking, reputation or ledger.
- `Aggregator`: a node that looks like a coordinator to its children and like one worker to its parent. It averages its group and pushes one update up, so the root's fan-in is the number of aggregators.