import type { Mixture, SourceConfig } from "../datasets/index.ts";
import type { GPTConfig } from "../model/index.ts";

/** Everything a worker needs to join. Source paths are resolved on the worker's own machine. */
export interface JobConfig {
  model: GPTConfig; seed: number; lr: number; steps: number; batch: number;
  sources: SourceConfig[]; mixture: Mixture;
}

/** Latest weights, and whether training is over. */
export interface Update { step: number; done: boolean; weights: Float32Array }

export interface Joined { worker: string; shard: number; job: JobConfig; update: Update }

/** Worker-side view of a coordinator. HTTP and WebSocket both implement it; strategies and workers never know which. */
export interface Link {
  join(): Promise<Joined>;
  /** Send grads computed at `step`; resolves with the weights to continue from (sync: after the round completes). */
  push(worker: string, step: number, loss: number, grads: Float32Array): Promise<Update>;
  close?(): void;
}
