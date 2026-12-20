import { makeBatcher } from "../../datasets/index.ts";
import { bench } from "../../bench/index.ts";
import { refFile } from "../../chunks/index.ts";
import { backend, useBackend } from "../../tensor/index.ts";
import { copyBase, getWeights, GPT, setWeights } from "../../model/index.ts";
import { loadCheckpoint } from "../../training/index.ts";
import { ensureTokenizers } from "../../tokenizers/index.ts";
import { AdamW, applyGrads, computeGrads, evalLoss, type Distill } from "../../training/index.ts";
import { vec } from "../../native/vec.ts";
import { Compressor } from "../helpers/codecs.ts";
import { localize } from "./share.ts";
import { joinHeaders } from "../../auth/index.ts";
import { addNoise, clipL2, maskUpdate, newKeyPair, rosterTag } from "../../privacy/index.ts";
import type { Link, WorkerStats } from "../domain/protocol.ts";

/** Join, then loop: compute grads on own data shard -> push -> adopt fresh weights, until the job is done. */
const workerStats = (): WorkerStats => {
  const s = bench.snapshot(),
    out: WorkerStats = { tokens: s.counters.tokens ?? 0 };
  for (const k of ["forward", "backward", "data.batch", "net.rtt", "net.wait"]) out[k] = s.phases[k]?.sum ?? 0;
  out["bytes.out"] = s.counters["net.bytes.out"] ?? 0;
  return out;
};

/** `from`: the URL this worker joined at, when it may not share the host's disk. `strict`: refuse anything the run did not share. */
export const runWorker = async (link: Link, onStep?: (step: number, loss: number) => void, { from, strict }: { from?: string; strict?: boolean } = {}) => {
  // ask the host to publish its data first: that can take minutes, and a joined worker is one the others wait for
  if (from) {
    const r = await fetch(`${from}/share`, { method: "POST", headers: joinHeaders(), timeout: false } as RequestInit);
    if (!r.ok && r.status !== 404) throw new Error(`the host could not share the run's data: ${r.status} ${await r.text()}`);
  }
  const kp = await newKeyPair(),
    joined = await link.join(kp.publicKey),
    { worker, shard, update } = joined;
  const job = from && (strict || joined.job.share) ? await localize(joined.job, from) : joined.job;
  if (job.backend)
    try {
      useBackend(job.backend);
    } catch (e) {
      if (!from) throw e;
    } // a joiner without the host's GPU computes on what it has
  const model = new GPT(job.model, job.seed);
  if (job.base) copyBase(model, (await loadCheckpoint(job.base.startsWith("ref:") ? await refFile(job.base.slice(4), job.peers ?? []) : job.base)).model);
  setWeights(model, update.weights, true);
  let kd: Distill | undefined;
  if (job.distill) {
    const t = (await loadCheckpoint(job.distill.teacher.startsWith("ref:") ? await refFile(job.distill.teacher.slice(4), job.peers ?? []) : job.distill.teacher)).model;
    if (t.cfg.vocab !== job.model.vocab) throw new Error(`teacher vocab ${t.cfg.vocab} != student vocab ${job.model.vocab}`);
    kd = { teacher: t, alpha: job.distill.alpha, temp: job.distill.temp };
  }
  await ensureTokenizers(job.tokenizers);
  const data = await makeBatcher(job.sources, job.mixture, { ctx: job.window ?? job.model.ctx, B: job.batch, seed: job.seed * 1000 + shard, holdout: true });
  let u = update,
    steps = 0;
  // memory safe mode: keep the GPU from spilling into system RAM. Before the first step the coordinator has not yet allocated its optimizer (4 floats per parameter) on the same GPU.
  const gpu = job.model.safeMemory ? backend().dev : undefined;
  const comp = new Compressor(job.codec ?? "f32"),
    inner = job.diloco ? new AdamW({ lr: job.lr }) : null;
  while (!u.done) {
    if (gpu) gpu.reserve = 256 * 2 ** 20 + (u.step === 0 ? u.weights.length * 16 : 0);
    // the held-out loss of the shared weights, about 100 times over a run
    let val: Record<string, number> = {};
    if (data.validation.length && (u.step % Math.max(10, Math.ceil(job.steps / 100)) === 0 || u.step === job.steps - 1))
      try {
        val = { "val.step": u.step, "val.loss": evalLoss(model, data.validation) };
      } catch (e) {
        console.error(`validation skipped at step ${u.step}: ${(e as Error).message}`); // a measurement must not end the run
      }
    let loss: number, out: Float32Array;
    if (inner) {
      // local steps: drift away from the shared weights, then send how far we moved
      const start = getWeights(model, true);
      loss = 0;
      for (let h = 0; h < job.diloco!.localSteps; h++) {
        const r = computeGrads(model, data.next(u.step / job.steps), kd);
        loss = r.loss;
        // constant on purpose: warming up or decaying either rate here gave a higher loss than this with outer momentum 0.9 (measured in the simulator)
        applyGrads(model, inner, r.grads, job.lr);
      }
      out = getWeights(model, true);
      const r = vec();
      if (r) {
        r.scale(out, -1);
        r.axpy(out, start, 1);
      } else for (let i = 0; i < out.length; i++) out[i] = start[i]! - out[i]!;
    } else ({ loss, grads: out } = computeGrads(model, data.next(u.step / job.steps), kd));
    const pv = job.privacy;
    if (pv?.clip) clipL2(out, pv.clip); // bound what one worker can contribute
    if (pv?.noise) addNoise(out, (pv.noise * pv.clip!) / Math.sqrt(pv.expected ?? 1)); // this worker's share of the DP noise
    let payload;
    if (pv?.secure) {
      // masked with a secret shared with every other worker in the roster; workers that joined after it froze sit the round out
      const r = u.roster;
      payload =
        r && worker in r.keys
          ? { codec: `secagg:${rosterTag(r)}`, n: out.length, bytes: await maskUpdate({ update: out, clip: pv.clip!, me: worker, roster: r, priv: kp.privateKey, step: u.step }) }
          : { codec: "sitout", n: 0, bytes: new Uint8Array(0) };
    } else payload = comp.compress(out);
    const t = performance.now();
    u = await link.push(worker, u.step, loss, payload, {
      ...workerStats(),
      ...val,
      ...(job.model.safeMemory ? { "mem.micro": model.cfg.microBatch ?? 0, "mem.blocks": +!!model.cfg.checkpoint, "mem.heads": +!!model.cfg.headCheckpoint } : {}),
    });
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
