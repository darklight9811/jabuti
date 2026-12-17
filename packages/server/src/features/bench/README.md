# bench
Measure first. `bench.span(name, fn)` / `spanAsync` / `add` / `count` / `observe` are used by every slice; spans cost two `performance.now()` calls.
- **Phases instrumented**: forward, backward, optimizer, step (training); data.batch, tokenize (datasets); aggregate, serialize, staleness, net.bytes.*, net.dropped (distributed coordinator); net.rtt vs net.wait (worker: barrier idle vs transfer, split using the coordinator's reported hold time).
- `bottleneck()` classifies time as compute / data / network and gives a verdict; `micro.ts` times matmul (GFLOPS per backend, so a WebGPU backend slots in) and per-op ms; `baseline.ts` compares against a saved baseline (direction-aware, tolerance); `chromeTrace()` exports for Perfetto.
- Workers send cumulative phase totals with each push, so the studio shows every worker's breakdown even across processes. The exported trace only contains the coordinator process's spans.
- **Rule:** every new slice adds its own spans and, where it has a hot path, a benchmark in `run.ts`.
- Scaling curves come with the network simulator.
