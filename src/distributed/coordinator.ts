import { bench } from "../bench/index.ts";
import { copyBase, GPT, getWeights, setWeights } from "../model/index.ts";
import { AdamW, applyGrads, applyOuter, lrAt, NesterovSGD } from "../training/index.ts";
import { decodePayload, type Payload } from "./codecs.ts";
import type { Joined, JobConfig, Update, WorkerStats } from "./protocol.ts";
import { Book } from "./ledger.ts";
import type { Hub, Strategy, Verdict } from "./strategy.ts";

/** Owns the authoritative weights + optimizer. Transport-agnostic: transports just call join/push. */
export class Coordinator implements Hub {
  step = 0;
  readonly workers = new Map<string, number>();
  readonly model: GPT;
  readonly history: { step: number; loss: number; at: number }[] = [];
  onStep?: (step: number, loss: number) => void;
  /** latest cumulative stats per worker, as reported with their pushes */
  readonly workerStats = new Map<string, WorkerStats>();
  startedAt = Date.now();
  /** who was used / rejected, and the signed ledger when one is attached (`book.ledger = new Ledger(identity)`) */
  readonly book = new Book();
  private shards = new Map<string, number>();
  private opt: AdamW;
  private outer: NesterovSGD | null;
  private losses: number[] = [];
  private snap: { step: number; w: Float32Array } | null = null;
  private count = 0;

  constructor(readonly job: JobConfig, readonly strategy: Strategy, init?: Float32Array, base?: GPT) {
    this.model = new GPT(job.model, job.seed);
    if (base) copyBase(this.model, base); // LoRA: frozen base lives on every node, only adapters travel
    if (init) setWeights(this.model, init, true);
    this.opt = new AdamW({ lr: job.lr });
    this.outer = job.diloco ? new NesterovSGD(job.diloco.outerLr, job.diloco.outerMomentum) : null;
  }

  get agg() { return this.job.aggregator; }
  shardOf = (w: string) => this.shards.get(w) ?? 0;

  get done() { return this.step >= this.job.steps; }

  update(): Update {
    if (this.snap?.step !== this.step) this.snap = { step: this.step, w: bench.span("serialize", () => getWeights(this.model, true)) };
    return { step: this.step, done: this.done, weights: this.snap.w };
  }

  join(): Joined {
    const n = ++this.count, shard = Math.ceil(n / (this.job.replicas ?? 1)), worker = `w${n}`;
    this.workers.set(worker, Date.now());
    this.shards.set(worker, shard);
    return { worker, shard, job: this.job, update: this.update() };
  }

  async push(worker: string, step: number, loss: number, payload: Payload, stats?: WorkerStats): Promise<Update> {
    this.workers.set(worker, Date.now());
    if (stats) this.workerStats.set(worker, stats);
    let waitMs = 0;
    if (!this.done) {
      const grads = decodePayload(payload);
      this.losses.push(loss);
      bench.observe("compression", (payload.n * 4) / Math.max(1, payload.bytes.length));
      bench.observe("staleness", this.step - step);
      bench.count("net.pushes");
      bench.count("net.bytes.in", payload.bytes.length);
      const t = performance.now();
      await this.strategy.push(this, worker, step, grads);
      waitMs = performance.now() - t;
      this.workers.set(worker, Date.now());
    }
    const u = this.update();
    bench.count("net.bytes.out", u.weights.byteLength);
    return { ...u, waitMs };
  }

  apply(grads: Float32Array, verdict: Verdict = { accepted: [], rejected: [] }) {
    if (this.outer) applyOuter(this.model, this.outer, grads);
    else applyGrads(this.model, this.opt, grads, lrAt(this.step, this.job.steps, this.job.lr));
    const loss = this.losses.reduce((a, b) => a + b, 0) / Math.max(1, this.losses.length);
    this.losses = [];
    this.history.push({ step: this.step, loss, at: Date.now() });
    this.step++;
    this.book.record(this.step, verdict, () => this.update().weights);
    this.onStep?.(this.step, loss);
  }
}
