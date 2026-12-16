# distributed
Data-parallel training across processes/machines.
- `Coordinator`: owns weights + optimizer (transport-agnostic `join`/`push`).
- `Strategy`: how grads become updates (`sync`: barrier + average, drops silent workers).
- `Link`: worker-side transport. `httpLink`/`serveHttp` now; WebSocket next.
- `runWorker(link)`: grads on its own data shard (seed = shard), push, adopt weights.
Workers load data locally, so folder paths in the job must exist on each worker.
