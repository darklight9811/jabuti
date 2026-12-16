/** How gradients from many workers become one weight update. Sync and async are interchangeable. */
export interface Strategy {
  readonly id: string;
  /** Called by the coordinator for each incoming gradient; returns new weights when it's time to publish. */
  onGrads(worker: string, step: number, grads: Float32Array): Float32Array | null;
}
