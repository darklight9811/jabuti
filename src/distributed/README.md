# distributed
Data-parallel training across processes/machines.
- `Coordinator`: owns weights + optimizer (transport-agnostic `join`/`push`).
- `Strategy`: how grads become updates (`sync`: barrier + average, drops silent workers).
- `Link`: worker-side transport. HTTP (`serveHttp`/`httpLink`) and WebSocket (`serveWs`/`wsLink`, binary frames). `connect(url)` picks one. `httpHandler`/`wsRoutes` mount into any Bun.serve.
- Strategies: `sync` (barrier + average) and `asynchronous` (apply on arrival, drop grads staler than `maxStale`).
- `runWorker(link)`: grads on its own data shard (seed = shard), push, adopt weights.
Workers load data locally, so folder paths in the job must exist on each worker.
