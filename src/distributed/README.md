# distributed
Data-parallel training across processes/machines.
- `Coordinator`: owns weights + optimizer (transport-agnostic `join`/`push`).
- `Strategy`: how grads become updates (`sync`: barrier + average, drops silent workers).
- `Link`: worker-side transport. HTTP (`serveHttp`/`httpLink`) and WebSocket (`serveWs`/`wsLink`, binary frames). `connect(url)` picks one. `httpHandler`/`wsRoutes` mount into any Bun.serve.
- Strategies: `sync` (barrier + average) and `asynchronous` (apply on arrival, drop grads staler than `maxStale`).
- `runWorker(link)`: grads on its own data shard (seed = shard), push, adopt weights.
Workers load data locally, so folder paths in the job must exist on each worker.

**Cheaper communication (PR 18):** `job.codec` picks what crosses the wire: `f32`, `int8` (per-256-block scale, ~3.9x smaller), `topk:f` / `topk8:f` (keep fraction f by magnitude, optionally int8 values). Lossy codecs go through error feedback (`Compressor`), so dropped mass is re-sent later. `job.diloco = {localSteps, outerLr, outerMomentum}` makes workers train H local AdamW steps and send the weight delta; the coordinator applies it with Nesterov SGD (`steps` then counts rounds). Downlink weights are still f32 (follow-up).
