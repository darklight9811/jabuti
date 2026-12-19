#!/usr/bin/env bun
// bun packages/server/src/bench/run.ts [--save] [--tolerance 0.5]
import { parseArgs } from "node:util";
import { backends, cpu, registerCuda, registerNative } from "../../tensor/index.ts";
import { GPT } from "../../model/index.ts";
import { train } from "../../training/index.ts";
import { demoJob, peer, simulate } from "../../simulator/index.ts";
import { bench, bottleneck, loadBaseline, matmulBench, type Metrics, opBench, rates, regressions, saveBaseline } from "../index.ts";

const { values: a } = parseArgs({ options: { save: { type: "boolean" }, tolerance: { type: "string", default: "0.5" }, file: { type: "string", default: "bench/baseline.json" } } });

const m: Metrics = {};
for (const r of matmulBench(undefined, [128, 256])) m[`matmul.${r.n}.gflops`] = { value: r.gflops, better: "higher" };
for (const [k, v] of Object.entries(opBench())) m[`op.${k}.ms`] = { value: v, better: "lower" };

bench.reset();
const ids = Int32Array.from({ length: 33 }, (_, i) => (i * 7) % 64);
train({ model: new GPT({ vocab: 64, ctx: 32, dim: 32, heads: 2, layers: 1 }), next: () => ({ x: ids.slice(0, 32), y: ids.slice(1, 33), B: 1, T: 32 }), steps: 15, lr: 1e-3 });
const r = rates(bench.snapshot());
m["train.tokensPerSec"] = { value: r.tokensPerSec, better: "higher" };
m["train.stepMs"] = { value: r.stepMs, better: "lower" };

for (const [k, v] of Object.entries(m)) console.log(k.padEnd(24), v.value.toFixed(2));

/** Every backend this machine has (native and CUDA register on demand), matmul at two sizes, speedup over the reference cpu. */
registerNative();
registerCuda();
console.log("\nbackends (matmul GFLOPS, speedup vs cpu)");
const ref = Object.fromEntries(matmulBench(cpu, [256, 512]).map((r) => [r.n, r.gflops]));
for (const be of backends()) {
  const rows = matmulBench(be, [256, 512]);
  console.log(`  ${be.id.padEnd(12)}` + rows.map((r) => `${r.n}: ${r.gflops.toFixed(1).padStart(8)} (${(r.gflops / ref[r.n]!).toFixed(1)}x)`).join("   "));
  for (const r of rows) m[`matmul.${be.id}.${r.n}.gflops`] = { value: r.gflops, better: "higher" };
}

/** Where the time went, per phase, and what the run was bound by. */
const phases = (title: string, s: ReturnType<typeof bench.snapshot>) => {
  const b = bottleneck(s.phases),
    total =
      Object.entries(s.phases)
        .filter(([k]) => !["step", "job"].includes(k))
        .reduce((n, [, v]) => n + v.sum, 0) || 1;
  console.log(`\n${title}: ${b.verdict}`);
  for (const [k, v] of Object.entries(s.phases)
    .filter(([k]) => !["step", "job"].includes(k))
    .sort((x, y) => y[1].sum - x[1].sum))
    console.log(`  ${k.padEnd(14)} ${v.sum.toFixed(1).padStart(8)} ms  ${((100 * v.sum) / total).toFixed(0).padStart(3)}%  (${v.n} calls)`);
};
phases("local run (1 process, 15 steps)", bench.snapshot());

// the same kind of job with two workers behind one coordinator: tokens/s of the whole group and what the network cost
bench.reset();
const two = await simulate({ job: demoJob({ steps: 15 }), peers: [peer(), peer()] }),
  s2 = bench.snapshot(),
  tokens = s2.counters.tokens ?? 0;
console.log(
  `\ntwo workers (sync): ${((tokens / two.wallMs) * 1000).toFixed(0)} tokens/s over ${two.steps} steps, ${(two.bytesPerStep / 1024).toFixed(1)} KiB/step on the wire, final loss ${two.finalLoss.toFixed(3)}`,
);
phases("two-worker run", s2);
console.log("");
if (a.save) {
  await saveBaseline(a.file!, m);
  console.log(`baseline saved to ${a.file}`);
} else {
  const base = await loadBaseline(a.file!);
  if (!base) console.log(`no baseline at ${a.file} (run with --save)`);
  else {
    const bad = regressions(base, m, +a.tolerance!);
    if (bad.length) {
      console.error("REGRESSIONS:", bad);
      process.exit(1);
    }
    console.log("no regressions vs baseline");
  }
}
