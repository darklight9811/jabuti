import { bench } from "../../bench/index.ts";
import { Compressor, decodePayload, type Payload } from "../helpers/codecs.ts";
import type { Joined, Link, Node, Update, WorkerStats } from "../domain/protocol.ts";
import type { Hub } from "../domain/strategy.ts";
import { sync } from "./strategies/sync.ts";

/** A node in the middle of the tree. To its children it looks like a coordinator; to its parent, like one worker.
 *  It waits for its children, averages them, then pushes ONE update upstream and hands the parent's fresh weights back down.
 *  So the root sees fan-in of #aggregators instead of #workers. */
export class Aggregator implements Node, Hub {
  readonly workers = new Map<string, number>();
  private strategy;
  private comp: Compressor;
  private losses: number[] = [];
  private n = 0;
  current: Update;

  private constructor(
    private up: Link,
    private joined: Joined,
    private o: { staleMs?: number },
  ) {
    this.current = joined.update;
    this.comp = new Compressor(joined.job.codec ?? "f32");
    this.strategy = sync({ staleMs: o.staleMs });
  }
  static async connect(up: Link, o: { staleMs?: number } = {}) {
    const j = await up.join();
    if (j.job.privacy?.secure) throw new Error("secure aggregation needs every worker to talk to the coordinator directly; it does not combine with aggregator nodes");
    return new Aggregator(up, j, o);
  }

  get step() {
    return this.current.step;
  }
  update = () => this.current;

  join(_key?: string): Joined {
    const k = ++this.n,
      worker = `${this.joined.worker}.${k}`;
    this.workers.set(worker, Date.now());
    const shard = this.joined.shard * 1000 + k;
    return { worker, shard, job: this.joined.job, update: this.current };
  }

  async push(worker: string, step: number, loss: number, payload: Payload, _stats?: WorkerStats): Promise<Update> {
    this.workers.set(worker, Date.now());
    if (this.current.done) return this.current;
    this.losses.push(loss);
    bench.count("net.pushes");
    await this.strategy.push(this, worker, step, decodePayload(payload));
    return this.current;
  }

  async apply(grads: Float32Array) {
    const loss = this.losses.reduce((a, b) => a + b, 0) / Math.max(1, this.losses.length);
    this.losses = [];
    const step = this.current.step;
    this.current = await this.up.push(this.joined.worker, step, loss, this.comp.compress(grads));
  }
}
