import type { Payload } from "./codecs.ts";
import type { Roster } from "../privacy/index.ts";

/** Who was used in an update and who was thrown out (and why). Recorded in the trust table and the ledger. */
export interface Verdict { accepted: string[]; rejected: { worker: string; reason: string }[] }

/** What a strategy may touch on the coordinator (or on an aggregator node: same contract one level down). */
export interface Hub {
  readonly step: number;
  /** worker id -> last time (ms) we heard from it */
  readonly workers: ReadonlyMap<string, number>;
  /** Robust aggregator spec for this job ("mean" | "median" | "trimmed:0.2" | "krum"). */
  readonly agg?: string;
  /** Data shard of a worker; workers with the same shard compute the same thing (job.replicas > 1) and are cross-checked. */
  shardOf(worker: string): number;
  /** Secure aggregation only: the frozen roster of this step, and a way to drop silent members and start over (new epoch = fresh masks). */
  roster?(): Roster & { tag: string };
  reroster?(drop: string[]): void;
  readonly secure?: boolean;
  readonly clip?: number;
  readonly minWorkers?: number;
  /** Run the optimizer on these grads and advance the step. May be async (an aggregator forwards upstream). */
  apply(grads: Float32Array, verdict?: Verdict): void | Promise<void>;
}

/** How incoming gradients turn into weight updates. Resolve when the worker may fetch fresh weights. */
export interface Strategy {
  readonly id: string;
  push(hub: Hub, worker: string, step: number, grads: Float32Array, payload?: Payload): Promise<void>;
}
