import { makeBatcher } from "../datasets/index.ts";
import { copyBase, GPT, setWeights } from "../model/index.ts";
import { loadCheckpoint } from "../training/index.ts";
import { ensureTokenizers } from "../tokenizers/index.ts";
import { computeGrads } from "../training/index.ts";
import type { Link } from "./protocol.ts";

/** Join, then loop: compute grads on own data shard -> push -> adopt fresh weights, until the job is done. */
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
    u = await link.push(worker, u.step, loss, grads);
    setWeights(model, u.weights, true);
    onStep?.(u.step, loss);
    steps++;
  }
  link.close?.();
  return { worker, steps, model };
};
