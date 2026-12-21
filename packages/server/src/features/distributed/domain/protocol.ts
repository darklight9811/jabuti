import type { FlatMixture, SourceConfig } from "../../datasets/index.ts";
import type { GPTConfig } from "../../model/index.ts";
import type { TokenizerSpec } from "../../tokenizers/index.ts";
import type { Payload } from "../helpers/codecs.ts";
import type { Privacy, Roster } from "../../privacy/index.ts";

/** Everything a worker needs to join. Source paths are resolved on the worker's own machine. */
export interface JobConfig {
  model: GPTConfig;
  seed: number;
  lr: number;
  steps: number;
  batch: number;
  sources: SourceConfig[];
  mixture: FlatMixture;
  tokenizers?: TokenizerSpec[];
  /** Training window (tokens per sequence); defaults to model.ctx. Smaller than ctx when fine-tuning a long-context base. */
  window?: number;
  /** Checkpoint path of the frozen base (LoRA jobs). Resolved on each worker's own disk. */
  base?: string;
  /** Where to fetch `ref:` assets (base checkpoints, datasets) from: peers' base URLs. */
  peers?: string[];
  /** Chunk-store refs of everything this job reads from the host's disk, so another machine can join without having those files (see app/share.ts). */
  share?: { base?: string; teacher?: string; sources: Record<string, string>; tokenizers: Record<string, string> };
  /** Learn from a bigger model: checkpoint path (or ref:<hash>) of the teacher, mix `alpha` (1 = ignore teacher), softmax `temp`. Teacher and student must share the vocabulary. */
  distill?: { teacher: string; alpha: number; temp: number };
  /** Compute backend workers switch to (see tensor/backends.ts). Default: whatever the worker process has. */
  backend?: string;
  /** Clipping, DP noise, privacy budget and secure aggregation (see src/privacy). */
  privacy?: Privacy;
  /** Wire codec for what workers send: "f32" (default), "int8", "topk:0.05", "topk8:0.05". Lossy codecs use error feedback. */
  codec?: string;
  /** DiLoCo-style: each worker runs `localSteps` AdamW steps on its own, then sends the weight delta; the coordinator applies it with Nesterov SGD. `steps` then counts rounds. */
  diloco?: { localSteps: number; outerLr: number; outerMomentum: number };
}

/** Latest weights, and whether training is over. */
export interface Update {
  step: number;
  done: boolean;
  weights: Float32Array;
  /** secure aggregation: who masks against whom this round */ roster?: Roster;
  /** time the coordinator held this push (barrier wait), so workers can split RTT from idle */ waitMs?: number;
}

/** Cumulative per-worker phase totals (ms) and tokens, sent along with each push for the performance tab. */
export type WorkerStats = Record<string, number>;

export interface Joined {
  worker: string;
  shard: number;
  job: JobConfig;
  update: Update;
}

/** What a worker talks to: the coordinator, or an aggregator node standing in for it. */
export interface Node {
  share?(): Promise<void>;
  join(key?: string): Joined;
  update(): Update;
  push(worker: string, step: number, loss: number, payload: Payload, stats?: WorkerStats): Promise<Update>;
}

/** Worker-side view of a coordinator. HTTP and WebSocket both implement it; strategies and workers never know which. */
export interface Link {
  /** `key`: public key for secure aggregation (only relayed to the other workers). */
  join(key?: string): Promise<Joined>;
  /** Send a gradient (or weight delta) computed at `step`; resolves with the weights to continue from (sync: after the round completes). */
  push(worker: string, step: number, loss: number, payload: Payload, stats?: WorkerStats): Promise<Update>;
  close?(): void;
}
