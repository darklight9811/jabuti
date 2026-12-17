import type { Payload } from "../helpers/codecs.ts";
import type { Roster } from "../../privacy/index.ts";

/** What a strategy may touch on the coordinator (or on an aggregator node: same contract one level down). */
export interface Hub {
  readonly step: number;
  /** worker id -> last time (ms) we heard from it */
  readonly workers: ReadonlyMap<string, number>;
  /** Secure aggregation only: the frozen roster of this step, and a way to drop silent members and start over (new epoch = fresh masks). */
  roster?(): Roster & { tag: string };
  reroster?(drop: string[]): void;
  readonly secure?: boolean;
  readonly clip?: number;
  readonly minWorkers?: number;
  /** Run the optimizer on these grads (the mean of `n` workers' updates) and advance the step. May be async (an aggregator forwards upstream). */
  apply(grads: Float32Array, n?: number): void | Promise<void>;
}

/** How incoming gradients turn into weight updates. Resolve when the worker may fetch fresh weights. */
export interface Strategy {
  readonly id: string;
  push(hub: Hub, worker: string, step: number, grads: Float32Array, payload?: Payload): Promise<void>;
}
