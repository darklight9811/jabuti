import { bench } from "../../bench/index.ts";
import type { Hub, Strategy } from "../strategy.ts";

/** Barrier + average: every live worker contributes to each step. Workers silent for `staleMs` stop being waited for. */
export const sync = ({ staleMs = 20_000 } = {}): Strategy => {
  let grads = new Map<string, Float32Array>(), waiters: (() => void)[] = [], timer: ReturnType<typeof setInterval> | null = null;

  const tryComplete = (hub: Hub) => {
    if (!grads.size) return;
    const now = Date.now();
    if (![...hub.workers].every(([w, seen]) => grads.has(w) || now - seen > staleMs)) return;
    const avg = new Float32Array([...grads.values()][0]!.length);
    bench.span("aggregate", () => { for (const g of grads.values()) for (let i = 0; i < avg.length; i++) avg[i]! += g[i]! / grads.size; });
    const done = waiters;
    grads = new Map(); waiters = [];
    if (timer) clearInterval(timer), (timer = null);
    hub.apply(avg);
    done.forEach((r) => r());
  };

  return {
    id: "sync",
    push(hub, worker, step, g) {
      if (step !== hub.step) return Promise.resolve(); // late for a finished round: just take fresh weights
      grads.set(worker, g);
      return new Promise<void>((res) => {
        waiters.push(res);
        timer ??= setInterval(() => tryComplete(hub), 1000);
        tryComplete(hub);
      });
    },
  };
};
