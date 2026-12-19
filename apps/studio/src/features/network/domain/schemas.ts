import { type } from "arktype";

export const Hist = type({ step: "number", loss: "number | null" }).array();
export const Run = type({
  steps: "number",
  wallMs: "number",
  finalLoss: "number | null",
  bytesPerStep: "number",
  "damaged?": "boolean",
  history: Hist,
  "aggregators?": "number",
  "privacy?": "object | null",
});
export type SimRun = typeof Run.infer;
export const Sim = type({ report: Run, control: Run.or("null") });
export const Scaling = type({ peers: "number", stepsPerSec: "number", finalLoss: "number", bytesPerStep: "number" }).array();
export const Nat = type({
  peers: "number",
  connected: "number",
  failed: "number",
  successRate: "number",
  relayedTrafficShare: "number",
  shares: { direct: "number", relayed: "number" },
  timeToConnectMs: { p50: "number", p95: "number" },
  matrix: { "[string]": { n: "number", ok: "number" } },
});
export const Matrix = type({ nats: "string[]", matrix: type({ path: "string", transport: "string" }).array().array() });
export const Presets = type("Record<string, unknown>");
export const PATH_COLOR: Record<string, string> = { direct: "#8fd1a6", "port-mapped": "#8fd1a6", "hole-punched": "#d9c88a", relay: "#d98aa0" };
