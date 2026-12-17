#!/usr/bin/env bun
// bun packages/server/src/bench/run.ts [--save] [--tolerance 0.5]
import { parseArgs } from "node:util";
import { GPT } from "../../model/index.ts";
import { train } from "../../training/index.ts";
import { bench, loadBaseline, matmulBench, type Metrics, opBench, rates, regressions, saveBaseline } from "../index.ts";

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
if (a.save) { await saveBaseline(a.file!, m); console.log(`baseline saved to ${a.file}`); }
else {
  const base = await loadBaseline(a.file!);
  if (!base) console.log(`no baseline at ${a.file} (run with --save)`);
  else {
    const bad = regressions(base, m, +a.tolerance!);
    if (bad.length) { console.error("REGRESSIONS:", bad); process.exit(1); }
    console.log("no regressions vs baseline");
  }
}
