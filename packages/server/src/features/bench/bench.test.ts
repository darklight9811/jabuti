import { expect, test } from "bun:test";
import { estimateStep } from "./app/speed.ts";
import { bench, bottleneck, chromeTrace, matmulBench, regressions } from "./index.ts";

test("spans, counters, observations, trace export", async () => {
  bench.reset();
  expect(bench.span("a", () => 42)).toBe(42);
  await bench.spanAsync("b", async () => {
    await Bun.sleep(5);
  });
  bench.add("c", 7);
  bench.count("tokens", 3);
  bench.count("tokens", 4);
  bench.observe("staleness", 2);
  bench.observe("staleness", 4);
  const s = bench.snapshot();
  expect(s.phases.a!.n).toBe(1);
  expect(s.phases.b!.sum).toBeGreaterThanOrEqual(4);
  expect(s.phases.c!.sum).toBe(7);
  expect(s.counters.tokens).toBe(7);
  expect(s.stats.staleness).toMatchObject({ n: 2, min: 2, max: 4, last: 4 });
  const t = chromeTrace(bench.spans);
  expect(t.traceEvents.map((e) => e.name)).toEqual(["a", "b", "c"]);
  expect(t.traceEvents[0]).toMatchObject({ ph: "X", pid: 1, tid: 1 });
});

test("bottleneck verdict", () => {
  expect(bottleneck({ forward: { sum: 70 }, backward: { sum: 20 }, "net.wait": { sum: 10 } }).verdict).toBe("compute-bound");
  expect(bottleneck({ forward: { sum: 10 }, "net.rtt": { sum: 40 }, "net.wait": { sum: 50 } }).verdict).toBe("network-bound");
  expect(bottleneck({ forward: { sum: 40 }, "data.batch": { sum: 30 }, "net.wait": { sum: 30 } }).verdict).toBe("balanced");
});

test("regression check is direction-aware and tolerant", () => {
  const base = { g: { value: 10, better: "higher" as const }, ms: { value: 10, better: "lower" as const } };
  expect(regressions(base, { g: { value: 8, better: "higher" }, ms: { value: 12, better: "lower" } }, 0.3)).toEqual([]);
  expect(regressions(base, { g: { value: 5, better: "higher" }, ms: { value: 20, better: "lower" } }, 0.3).map((r) => r.metric)).toEqual(["g", "ms"]);
  expect(regressions(base, { g: { value: 50, better: "higher" }, ms: { value: 1, better: "lower" } })).toEqual([]); // faster is fine
});

test("matmul microbenchmark reports positive GFLOPS", () => {
  expect(matmulBench(undefined, [32])[0]!.gflops).toBeGreaterThan(0);
});

test("spans disabled cost next to nothing (the overhead stated in the README)", () => {
  const N = 300_000;
  let x = 0;
  const f = () => ++x,
    per = (g: () => void) => {
      const t = performance.now();
      g();
      return ((performance.now() - t) / N) * 1e6;
    }; // ns per call
  per(() => {
    for (let i = 0; i < N; i++) bench.span("a", f);
  }); // warm up
  bench.enabled = false;
  const off = Math.min(
    ...[1, 2, 3].map(() =>
      per(() => {
        for (let i = 0; i < N; i++) bench.span("a", f);
      }),
    ),
  );
  bench.enabled = true;
  bench.reset();
  expect(off).toBeLessThan(100); // measured: about 3 ns
});

test("step-time estimate: measured on this machine, grows with the model and with recomputation", () => {
  const small = { dim: 32, layers: 1, ctx: 32, batch: 2 },
    big = { dim: 64, layers: 4, ctx: 64, batch: 4 };
  const a = estimateStep("cpu", small),
    b = estimateStep("cpu", big),
    c = estimateStep("cpu", { ...big, lowMem: true });
  expect(a.gflops).toBeGreaterThan(0);
  expect(b.stepSeconds).toBeGreaterThan(a.stepSeconds * 4);
  expect(c.stepSeconds).toBeCloseTo(b.stepSeconds * 1.5, 6);
});
