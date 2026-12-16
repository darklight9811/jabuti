import { makeBatcher } from "../datasets/index.ts";
import { bench } from "../bench/index.ts";
import { copyBase, GPT, setWeights } from "../model/index.ts";
import { loadCheckpoint } from "../training/index.ts";
import { ensureTokenizers } from "../tokenizers/index.ts";
import { computeGrads } from "../training/index.ts";
import type { Link, WorkerStats } from "./protocol.ts";

/** Join, then loop: compute grads on own data shard -> push -> adopt fresh weights, until the job is done. */
const workerStats = (): WorkerStats => {
  const s = bench.snapshot(), out: WorkerStats = { tokens: s.counters.tokens ?? 0 };
  for (const k of ["forward", "backward", "data.batch", "net.rtt", "net.wait"]) out[k] = s.phases[k]?.sum ?? 0;
  return out;
};

export const runWorker = async (link: Link, onStep?: (step: number, loss: number) => void) => {
  const { worker, shard, job, update } = await link.join();
  const model = new GPT(job.model, job.seed);
  if (job.base) copyBase(model, (await loadCheckpoint(job.base)).model);
  setWeights(model, update.weights, true);
  await ensureTokenizers(job.tokenizers);
  const data = await makeBatcher(job.sources, job.mixture, { ctx: job.window ?? job.model.ctx, B: job.batch, seed: job.seed * 1000 + shard });
  let u = update, steps = 0;
  while (!u.done) {
    const { loss, grads } = computeGrads(model, data.next());
    const t = performance.now();
    u = await link.push(worker, u.step, loss, grads, workerStats());
    const wait = u.waitMs ?? 0; // barrier wait on the coordinator = idle; the rest of the round trip = transfer
    bench.add("net.wait", wait);
    bench.add("net.rtt", Math.max(0, performance.now() - t - wait));
    setWeights(model, u.weights, true);
    onStep?.(u.step, loss);
    steps++;
  }
  link.close?.();
  return { worker, steps, model };
};
