import { bench } from "../../bench/index.ts";
import type { Strategy } from "../strategy.ts";

/** No barrier: apply each worker's grads as they arrive, dropping ones computed on weights older than `maxStale` steps (or containing NaN/inf). */
export const asynchronous = ({ maxStale = 8 } = {}): Strategy => ({
  id: "async",
  async push(hub, worker, step, grads) {
    if (hub.step - step > maxStale) bench.count("net.dropped");
    else if (!grads.every(Number.isFinite)) bench.count("net.rejected");
    else hub.apply(grads, { accepted: [worker], rejected: [] });
  },
});
