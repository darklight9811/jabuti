import { bench } from "../../bench/index.ts";
import type { Strategy } from "../strategy.ts";

/** No barrier: apply each worker's grads as they arrive, dropping ones computed on weights older than `maxStale` steps. */
export const asynchronous = ({ maxStale = 8 } = {}): Strategy => ({
  id: "async",
  async push(hub, _worker, step, grads) {
    if (hub.step - step <= maxStale) hub.apply(grads);
    else bench.count("net.dropped");
  },
});
