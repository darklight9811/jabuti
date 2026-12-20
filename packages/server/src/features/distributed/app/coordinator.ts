import { bench } from "../../bench/index.ts";
import { Accountant, rosterTag, type Roster } from "../../privacy/index.ts";
import { copyBase, GPT, getWeights, setWeights } from "../../model/index.ts";
import { backends } from "../../tensor/index.ts";
import { AdamW, applyGrads, applyOuter, lrAt, NesterovSGD, type AdamSnapshot } from "../../training/index.ts";
import { decodePayload, type Payload } from "../helpers/codecs.ts";
import type { Joined, JobConfig, Update, WorkerStats } from "../domain/protocol.ts";
import type { Hub, Strategy } from "../domain/strategy.ts";

export interface Snapshot {
  step: number;
  weights: Float32Array;
  adam?: AdamSnapshot;
  outer?: Float32Array;
  history: { step: number; loss: number; at: number; val?: number }[];
  zs: number[];
}

/** Owns the authoritative weights + optimizer. Transport-agnostic: transports just call join/push. */
export class Coordinator implements Hub {
  step = 0;
  readonly workers = new Map<string, number>();
  readonly model: GPT;
  readonly history: { step: number; loss: number; at: number; val?: number }[] = [];
  /** the weights right now have the lowest held-out loss so far */
  onBest?: () => void;
  private bestVal = Infinity;
  /** held-out loss waiting for its step to be recorded */
  private val?: { step: number; loss: number };
  onStep?: (step: number, loss: number) => void;
  /** publishes the job's data for workers on other machines and fills `job.share`; set by the server that hosts the run */
  share?: () => Promise<void>;
  /** latest cumulative stats per worker, as reported with their pushes */
  readonly workerStats = new Map<string, WorkerStats>();
  startedAt = Date.now();
  /** DP budget spent so far (only when job.privacy.noise is set) */
  readonly accountant: Accountant;
  private keys = new Map<string, string>();
  private ros: (Roster & { step: number; frozen: boolean }) | null = null;
  private budgetHit = false;
  private opt: AdamW;
  private outer: NesterovSGD | null;
  private losses: number[] = [];
  private snap: { step: number; w: Float32Array } | null = null;
  private count = 0;

  constructor(
    readonly job: JobConfig,
    readonly strategy: Strategy,
    init?: Float32Array,
    base?: GPT,
  ) {
    this.accountant = new Accountant(job.privacy?.delta);
    if (job.privacy?.secure && !job.privacy.clip) throw new Error("secure aggregation needs privacy.clip (updates are fixed-point encoded within that bound)");
    if (job.privacy?.noise && !job.privacy.clip) throw new Error("DP noise needs privacy.clip (the sensitivity)");
    this.model = new GPT(job.model, job.seed);
    if (base) copyBase(this.model, base); // LoRA: frozen base lives on every node, only adapters travel
    if (init) setWeights(this.model, init, true);
    this.opt = new AdamW({ lr: job.lr }, backends().find((b) => b.id === job.backend)?.dev);
    this.outer = job.diloco ? new NesterovSGD(job.diloco.outerLr, job.diloco.outerMomentum) : null;
  }

  get clip() {
    return this.job.privacy?.clip;
  }
  get secure() {
    return !!this.job.privacy?.secure;
  }
  get minWorkers() {
    return this.job.privacy?.minWorkers ?? 2;
  }
  get done() {
    return this.step >= this.job.steps || this.budgetHit;
  }

  /** Secure aggregation: the roster is open while workers are still joining and freezes at the step's first push. */
  roster() {
    if (!this.ros || this.ros.step !== this.step) this.ros = { step: this.step, epoch: 0, frozen: false, keys: {} };
    if (!this.ros.frozen) this.ros.keys = Object.fromEntries([...this.keys]);
    return { epoch: this.ros.epoch, keys: this.ros.keys, tag: rosterTag(this.ros) };
  }
  reroster(drop: string[]) {
    const r = this.roster();
    this.ros = { step: this.step, epoch: r.epoch + 1, frozen: true, keys: Object.fromEntries(Object.entries(r.keys).filter(([w]) => !drop.includes(w))) };
  }

  /** Everything that changes during training, so a paused run continues as if it had never stopped. */
  snapshot(): Snapshot {
    return { step: this.step, weights: getWeights(this.model, true), adam: this.opt.save(), outer: this.outer?.save(), history: this.history.slice(), zs: this.accountant.zs.slice() };
  }
  restore(s: Snapshot) {
    setWeights(this.model, s.weights, true);
    if (s.adam) this.opt.load(s.adam);
    if (s.outer) this.outer?.load(s.outer);
    this.step = s.step;
    this.history.push(...s.history);
    for (const h of s.history) if (h.val !== undefined) this.bestVal = Math.min(this.bestVal, h.val);
    for (const z of s.zs) this.accountant.add(z);
  }

  update(): Update {
    if (this.snap?.step !== this.step) this.snap = { step: this.step, w: bench.span("serialize", () => getWeights(this.model, true)) };
    return { step: this.step, done: this.done, weights: this.snap.w, ...(this.job.privacy?.secure ? { roster: this.roster() } : {}) };
  }

  join(key?: string): Joined {
    const shard = ++this.count,
      worker = `w${shard}`;
    this.workers.set(worker, Date.now());
    if (key) this.keys.set(worker, key);
    return { worker, shard, job: this.job, update: this.update() };
  }

  async push(worker: string, step: number, loss: number, payload: Payload, stats?: WorkerStats): Promise<Update> {
    this.workers.set(worker, Date.now());
    if (stats) this.workerStats.set(worker, stats);
    const val = stats?.["val.loss"];
    // several workers report the same step: the first one counts
    if (val !== undefined && Number.isFinite(val) && !this.done && this.val?.step !== stats!["val.step"]) {
      this.val = { step: stats!["val.step"]!, loss: val };
      const recorded = this.history[this.val.step];
      if (recorded) recorded.val = val; // async: the step moved on while this worker computed
      // the weights are only the measured ones while the step has not moved; untrained weights are not worth keeping
      if (this.val.step === this.step && this.step > 0 && val < this.bestVal) this.onBest?.();
      this.bestVal = Math.min(this.bestVal, val);
    }
    let waitMs = 0;
    if (!this.done) {
      const secure = payload.codec.startsWith("secagg") || payload.codec === "sitout";
      if (this.job.privacy?.secure && Object.keys(this.roster().keys).length >= this.minWorkers) this.ros!.frozen = true;
      const grads = secure ? new Float32Array(0) : decodePayload(payload);
      this.losses.push(loss);
      if (!secure) bench.observe("compression", (payload.n * 4) / Math.max(1, payload.bytes.length));
      bench.observe("staleness", this.step - step);
      bench.count("net.pushes");
      bench.count("net.bytes.in", payload.bytes.length);
      const t = performance.now();
      await this.strategy.push(this, worker, step, grads, payload);
      waitMs = performance.now() - t;
      this.workers.set(worker, Date.now());
    }
    const u = this.update();
    bench.count("net.bytes.out", u.weights.byteLength);
    return { ...u, waitMs };
  }

  apply(grads: Float32Array, contributors = 1) {
    if (this.outer) applyOuter(this.model, this.outer, grads);
    else applyGrads(this.model, this.opt, grads, lrAt(this.step, this.job.steps, this.job.lr));
    const loss = this.losses.reduce((a, b) => a + b, 0) / Math.max(1, this.losses.length);
    this.losses = [];
    this.history.push({ step: this.step, loss, at: Date.now(), ...(this.val?.step === this.step ? { val: this.val.loss } : {}) });
    this.step++;
    const p = this.job.privacy;
    if (p?.noise && p.clip) {
      // the summed update carries N(0, (z*clip)^2 * n / expected) noise: effective multiplier z*sqrt(n/expected)
      const n = Math.max(1, contributors);
      this.accountant.add(p.noise * Math.sqrt(n / (p.expected ?? 1)));
      if (p.maxEpsilon && this.accountant.epsilon > p.maxEpsilon) this.budgetHit = true;
    }
    this.onStep?.(this.step, loss);
  }
}
