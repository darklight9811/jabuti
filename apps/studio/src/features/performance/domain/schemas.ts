import { type } from "arktype";

export const Perf = type({
  runs: type({
    label: "string",
    at: "number",
    strategy: "string",
    workers: "number",
    steps: "number",
    tokensPerSec: "number",
    stepMs: "number",
    verdict: "string",
    "share?": "Record<string, number>",
    "dropRate?": "number",
    "bytes?": { in: "number", out: "number" },
  }).array(),
  "live?": type({
    step: "number",
    tokensPerSec: "number",
    stepMs: "number",
    report: { verdict: "string" },
    "workers?": type({ "[string]": "string | number" }).array(),
    "coordinator?": { "[string]": { sum: "number", n: "number" } },
    "bytes?": { in: "number", out: "number" },
    "memory?": { rss: "number" },
  }).or("null"),
});
export type PerfRun = (typeof Perf.infer)["runs"][number];
export const Micro = type({ backends: type({ id: "string", matmul: type({ n: "number", gflops: "number" }).array() }).array(), ops: "Record<string, number>" });
export const Deleted = type({ ok: "boolean" });
/** The phases a worker's step time is split into, and the colour of each. */
export const PHASE_COLORS: Record<string, string> = { forward: "#4aa3df", backward: "#2f6f9f", "data.batch": "#e6b35a", "net.rtt": "#a99be0", "net.wait": "#555e6b" };
