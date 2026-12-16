import { bench } from "../bench/index.ts";
import { Compressor, decodePayload, type Payload } from "./codecs.ts";
import { Book } from "./ledger.ts";
import type { Joined, Link, Node, Update, WorkerStats } from "./protocol.ts";
import type { Hub, Verdict } from "./strategy.ts";
import { sync } from "./strategies/sync.ts";

/** A node in the middle of the tree. To its children it looks like a coordinator; to its parent, like one worker.
 *  It waits for its children, screens and aggregates them (robustly), then pushes ONE update upstream and hands the parent's fresh weights back down.
 *  So the root sees fan-in of #aggregators instead of #workers, and a cheater has to fool a local group before it can reach the root. */
export class Aggregator implements Node, Hub {
  readonly workers = new Map<string, number>();
  readonly book = new Book();
  private shards = new Map<string, number>();
  private strategy;
  private comp: Compressor;
  private losses: number[] = [];
  private n = 0;
  current: Update;

  private constructor(private up: Link, private joined: Joined, private o: { agg?: string; staleMs?: number; replicas?: number }) {
    this.current = joined.update;
    this.comp = new Compressor(joined.job.codec ?? "f32");
    this.strategy = sync({ staleMs: o.staleMs });
  }
  static async connect(up: Link, o: { agg?: string; staleMs?: number; replicas?: number } = {}) {
    const j = await up.join();
    if (j.job.privacy?.secure) throw new Error("secure aggregation needs every worker to talk to the coordinator directly; it does not combine with aggregator nodes");
    return new Aggregator(up, j, o);
  }

  get step() { return this.current.step; }
  get agg() { return this.o.agg ?? this.joined.job.aggregator; }
  shardOf = (w: string) => this.shards.get(w) ?? 0;
  update = () => this.current;

  join(_key?: string): Joined {
    const k = ++this.n, worker = `${this.joined.worker}.${k}`, rep = this.o.replicas ?? this.joined.job.replicas ?? 1;
    this.workers.set(worker, Date.now());
    const shard = this.joined.shard * 1000 + Math.ceil(k / rep);
    this.shards.set(worker, shard);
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

  async apply(grads: Float32Array, verdict: Verdict) {
    const loss = this.losses.reduce((a, b) => a + b, 0) / Math.max(1, this.losses.length);
    this.losses = [];
    const step = this.current.step;
    this.current = await this.up.push(this.joined.worker, step, loss, this.comp.compress(grads));
    this.book.record(step + 1, verdict, () => this.current.weights);
  }
}
