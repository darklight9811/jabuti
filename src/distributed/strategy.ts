/** What a strategy may touch on the coordinator. */
export interface Hub {
  readonly step: number;
  /** worker id -> last time (ms) we heard from it */
  readonly workers: ReadonlyMap<string, number>;
  /** Run the optimizer on these grads and advance the step. */
  apply(grads: Float32Array): void;
}

/** How incoming gradients turn into weight updates. Resolve when the worker may fetch fresh weights. */
export interface Strategy {
  readonly id: string;
  push(hub: Hub, worker: string, step: number, grads: Float32Array): Promise<void>;
}
