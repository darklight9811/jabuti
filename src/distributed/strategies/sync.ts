import { bench } from "../../bench/index.ts";
import { sumMasked } from "../../privacy/index.ts";
import type { Payload } from "../codecs.ts";
import { screen } from "../robust.ts";
import type { Hub, Strategy } from "../strategy.ts";

type Waiter = [() => void, (e: unknown) => void];

/** Barrier + robust average: every live worker contributes to each step, then `screen` decides whose gradient counts. Workers silent for `staleMs` stop being waited for.
 *  Secure jobs (hub.roster) take the masked path instead: only the sum is ever visible, so there is nothing to screen. */
export const sync = ({ staleMs = 20_000 } = {}): Strategy => {
  let grads = new Map<string, Float32Array>(), waiters: Waiter[] = [], timer: ReturnType<typeof setInterval> | null = null;
  /** secure path: bytes = masked update (null = this worker sits the round out), tag = roster it masked against */
  let sec = new Map<string, { bytes: Uint8Array | null; tag: string; w: Waiter }>();

  const stop = () => { if (timer) clearInterval(timer), (timer = null); };

  const tryComplete = (hub: Hub) => {
    if (hub.secure) return trySecure(hub);
    if (!grads.size) return;
    const now = Date.now();
    if (![...hub.workers].every(([w, seen]) => grads.has(w) || now - seen > staleMs)) return;
    const round = [...grads], done = waiters;
    grads = new Map(); waiters = [];
    stop();
    const { avg, verdict } = bench.span("aggregate", () => screen(round, (w) => hub.shardOf(w), hub.agg));
    bench.count("net.rejected", verdict.rejected.length);
    if (!avg) return done.forEach(([res]) => res()); // nothing trustworthy: workers retry this step
    Promise.resolve(hub.apply(avg, verdict)).then(() => done.forEach(([res]) => res()), (e) => done.forEach(([, rej]) => rej(e)));
  };

  const trySecure = (hub: Hub) => {
    const r = hub.roster!(), members = Object.keys(r.keys), now = Date.now();
    for (const [w, e] of sec) if (e.bytes && e.tag !== r.tag) { sec.delete(w); e.w[0](); } // masked against an outdated roster: bounce, the worker masks again
    if (members.length < (hub.minWorkers ?? 2)) return; // a lone worker's "sum" would be its own update
    const pushed = members.filter((w) => sec.get(w)?.bytes);
    const release = (f: (w: Waiter) => void) => { const all = [...sec.values()]; sec = new Map(); stop(); all.forEach((e) => f(e.w)); };
    if (pushed.length === members.length) {
      const parts = pushed.map((w) => sec.get(w)!.bytes!), sum = bench.span("aggregate", () => sumMasked(parts, hub.clip!));
      for (let i = 0; i < sum.length; i++) sum[i]! /= members.length;
      Promise.resolve(hub.apply(sum, { accepted: members, rejected: [] })).then(() => release(([res]) => res()), (e) => release(([, rej]) => rej(e)));
      return;
    }
    const missing = members.filter((w) => !pushed.includes(w));
    if (pushed.length && missing.every((w) => now - (hub.workers.get(w) ?? 0) > staleMs)) { // dropout after masking: the sum can no longer be unmasked, start the round over without them
      hub.reroster!(missing);
      release(([res]) => res());
    }
  };

  return {
    id: "sync",
    push(hub, worker, step, g, payload?: Payload) {
      if (step !== hub.step) return Promise.resolve(); // late for a finished round: just take fresh weights
      return new Promise<void>((res, rej) => {
        if (hub.secure) {
          const r = hub.roster!(), codec = payload?.codec ?? "", inRound = worker in r.keys && codec.startsWith("secagg:");
          if (inRound && codec.slice(7) !== r.tag) return res(); // stale mask: bounce
          sec.set(worker, { bytes: inRound ? payload!.bytes : null, tag: inRound ? codec.slice(7) : "", w: [res, rej] });
        } else { grads.set(worker, g); waiters.push([res, rej]); }
        timer ??= setInterval(() => tryComplete(hub), 1000);
        tryComplete(hub);
      });
    },
  };
};
