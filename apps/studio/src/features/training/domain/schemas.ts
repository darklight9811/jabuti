import { type } from "arktype";

export const Job = type({
  step: "number",
  steps: "number",
  done: "boolean",
  workers: "number",
  strategy: "string",
  history: "number[]",
  stats: {
    elapsedMs: "number",
    first: "number | null",
    last: "number | null",
    min: "number | null",
    minStep: "number | null",
    avg: "number | null",
    recent: "number | null",
    stepsPerSec: "number | null",
    etaMs: "number | null",
  },
  tokenizer: "string",
  "phase?": "string",
  "stalled?": "boolean",
  "sinceStepMs?": "number",
  "port?": "number",
  "level?": type({ level: "number", levels: "number", steps: "number" }).or("null"),
  "pauseAtLevelEnd?": "boolean",
}).or("null");
/** A run on another server that this one is helping with; `job` is what that server reports. */
export const Joined = type({ url: "string", workers: "number", alive: "number", job: Job }).or("null");
export const Runs = type({ name: "string", kind: "'run' | 'adapter'", bytes: "number", at: "number" }).array();
export const Paused = type({ id: "string", name: "string", step: "number", steps: "number", levelSteps: "number", savedAt: "number", bytes: "number" }).array();
export const TrainForm = type({
  mixture: "string > 0",
  steps: "number.integer > 0",
  strategy: "'sync' | 'async'",
  workers: "1 <= number.integer <= 16",
  batch: "number.integer > 0",
  ctx: "number.integer > 0",
  dim: "number.integer > 0",
  heads: "number.integer > 0",
  layers: "number.integer > 0",
  lr: "number > 0",
  "init?": "string",
  rank: "number.integer >= 0",
  "teacher?": "string",
  "alpha?": "number",
  temp: "number > 0",
  backend: "string",
  clip: "number >= 0",
  noise: "number >= 0",
  maxEps: "number >= 0",
  secure: "boolean",
  cleanData: "boolean",
  lowMem: "boolean",
  safeMemory: "boolean",
  greedyMemory: "boolean",
  microBatch: "number.integer >= 0",
  localSteps: "number.integer >= 1",
  codec: "string",
  checkpointing: "boolean",
});
export type TrainForm = typeof TrainForm.infer;
