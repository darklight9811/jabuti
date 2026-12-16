import { copyBase, GPT, getWeights, setWeights } from "../model/index.ts";
import { AdamW, applyGrads, lrAt } from "../training/index.ts";
import type { Joined, JobConfig, Update } from "./protocol.ts";
import type { Hub, Strategy } from "./strategy.ts";

/** Owns the authoritative weights + optimizer. Transport-agnostic: transports just call join/push. */
export class Coordinator implements Hub {
  step = 0;
  readonly workers = new Map<string, number>();
  readonly model: GPT;
  readonly history: { step: number; loss: number; at: number }[] = [];
  onStep?: (step: number, loss: number) => void;
  private opt: AdamW;
  private losses: number[] = [];
  private snap: { step: number; w: Float32Array } | null = null;
  private count = 0;

  constructor(readonly job: JobConfig, readonly strategy: Strategy, init?: Float32Array, base?: GPT) {
    this.model = new GPT(job.model, job.seed);
    if (base) copyBase(this.model, base); // LoRA: frozen base lives on every node, only adapters travel
    if (init) setWeights(this.model, init, true);
    this.opt = new AdamW({ lr: job.lr });
  }

  get done() { return this.step >= this.job.steps; }

  update(): Update {
    if (this.snap?.step !== this.step) this.snap = { step: this.step, w: getWeights(this.model, true) };
    return { step: this.step, done: this.done, weights: this.snap.w };
  }

  join(): Joined {
    const shard = ++this.count, worker = `w${shard}`;
    this.workers.set(worker, Date.now());
    return { worker, shard, job: this.job, update: this.update() };
  }

  async push(worker: string, step: number, loss: number, grads: Float32Array): Promise<Update> {
    this.workers.set(worker, Date.now());
    if (!this.done) {
      this.losses.push(loss);
      await this.strategy.push(this, worker, step, grads);
      this.workers.set(worker, Date.now());
    }
    return this.update();
  }

  apply(grads: Float32Array) {
    applyGrads(this.model, this.opt, grads, lrAt(this.step, this.job.steps, this.job.lr));
    const loss = this.losses.reduce((a, b) => a + b, 0) / Math.max(1, this.losses.length);
    this.losses = [];
    this.history.push({ step: this.step, loss, at: Date.now() });
    this.step++;
    this.onStep?.(this.step, loss);
  }
}
