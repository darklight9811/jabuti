import { bench } from "../../bench/index.ts";
import { screen } from "../robust.ts";
import type { Hub, Strategy } from "../strategy.ts";

/** Barrier + robust average: every live worker contributes to each step, then `screen` decides whose gradient counts. Workers silent for `staleMs` stop being waited for. */
export const sync = ({ staleMs = 20_000 } = {}): Strategy => {
  let grads = new Map<string, Float32Array>(), waiters: [() => void, (e: unknown) => void][] = [], timer: ReturnType<typeof setInterval> | null = null;

  const tryComplete = (hub: Hub) => {
    if (!grads.size) return;
    const now = Date.now();
    if (![...hub.workers].every(([w, seen]) => grads.has(w) || now - seen > staleMs)) return;
    const round = [...grads], done = waiters;
    grads = new Map(); waiters = [];
    if (timer) clearInterval(timer), (timer = null);
    const { avg, verdict } = bench.span("aggregate", () => screen(round, (w) => hub.shardOf(w), hub.agg));
    bench.count("net.rejected", verdict.rejected.length);
    if (!avg) return done.forEach(([res]) => res()); // nothing trustworthy: workers retry this step
    Promise.resolve(hub.apply(avg, verdict)).then(() => done.forEach(([res]) => res()), (e) => done.forEach(([, rej]) => rej(e)));
  };

  return {
    id: "sync",
    push(hub, worker, step, g) {
      if (step !== hub.step) return Promise.resolve(); // late for a finished round: just take fresh weights
      grads.set(worker, g);
      return new Promise<void>((res, rej) => {
        waiters.push([res, rej]);
        timer ??= setInterval(() => tryComplete(hub), 1000);
        tryComplete(hub);
      });
    },
  };
};
