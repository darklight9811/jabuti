import { vec } from "../../native/vec.ts";
import { type ChunkStore } from "../../chunks/index.ts";
import { makeBatcher, type SourceConfig } from "../../datasets/index.ts";
import { GPT, type GPTConfig, setWeights } from "../../model/index.ts";
import { rng } from "../../tensor/index.ts";
import { GossipPeer, lossOn } from "../domain/peer.ts";
import { publishCheckpoint, type PublishedCheckpoint } from "./publish.ts";
import { memWire, type Wire } from "../domain/wire.ts";

export interface SwarmOpts {
  /** each group trains on its own text: non-IID data is the whole point of watching group loss vs global loss */
  groups: { name: string; text: string }[];
  peers: number;
  model: Omit<GPTConfig, "vocab"> & { vocab?: number };
  lr?: number;
  batch?: number;
  local?: number;
  topology?: "random" | "ring";
  dropRate?: number;
  latencyMs?: number;
  seed?: number;
  /** every N rounds the peer whose turn it is signs and publishes a checkpoint into `store` */
  publishEvery?: number;
  store?: ChunkStore;
}

export interface Point {
  round: number;
  global: number;
  groups: Record<string, number>;
  own: Record<string, number>;
  spread: number;
}

/** An in-process swarm: real peers, real training, gossip over a lossy simulated wire. Same peer code as the HTTP node. */
export class Swarm {
  readonly peers = new Map<string, GossipPeer>();
  readonly history: Point[] = [];
  readonly published: PublishedCheckpoint[] = [];
  readonly edges: [string, string][] = [];
  round = 0;
  private n = 0;
  private wire: Wire;
  private r: () => number;
  private evalModel: GPT;
  private evalData = new Map<string, { next(): import("../../training/index.ts").Batch }>();
  private sources: SourceConfig[];

  private constructor(
    readonly o: SwarmOpts,
    private cfg: GPTConfig,
  ) {
    this.r = rng(o.seed ?? 1);
    this.wire = memWire(this.peers, { latencyMs: o.latencyMs, dropRate: o.dropRate, r: this.r });
    this.evalModel = new GPT(cfg, 1);
    this.sources = o.groups.map((g) => ({ id: g.name, kind: "inline" as const, modality: "text" as const, text: g.text }));
  }

  static async create(o: SwarmOpts) {
    const s = new Swarm(o, { vocab: 256, ...o.model } as GPTConfig);
    for (const g of o.groups) s.evalData.set(g.name, await s.batcher(g.name, 9_999));
    for (let i = 0; i < o.peers; i++) await s.addPeer(o.groups[i % o.groups.length]!.name);
    return s;
  }

  private batcher = (group: string, seed: number) =>
    makeBatcher(this.sources, { id: group, entries: [{ source: group, weight: 1, tokenizer: "text/bytes" }] }, { ctx: this.cfg.ctx, B: this.o.batch ?? 4, seed });

  /** A newcomer starts from a random live peer's weights (what a real joiner would download), not from scratch. */
  async addPeer(group: string) {
    const id = `p${++this.n}`,
      model = new GPT(this.cfg, 1),
      donor = this.alive()[0];
    if (donor) setWeights(model, donor.weights(), true);
    const p = new GossipPeer(id, group, model, await this.batcher(group, 1000 + this.n), this.o.lr ?? 5e-3);
    this.peers.set(id, p);
    return p;
  }
  remove(id: string) {
    const p = this.peers.get(id);
    if (p) p.alive = false;
  }
  alive = () => [...this.peers.values()].filter((p) => p.alive);

  private target(p: GossipPeer, live: GossipPeer[]) {
    const others = live.filter((q) => q !== p);
    if (!others.length) return null;
    if (this.o.topology !== "ring") return others[Math.floor(this.r() * others.length)]!;
    const all = [...this.peers.values()].filter((q) => q.alive),
      i = all.indexOf(p);
    return all[(i + (this.r() < 0.5 ? 1 : all.length - 1)) % all.length]!;
  }

  async step() {
    const live = this.alive();
    this.round++;
    this.edges.length = 0;
    for (const p of live) p.train(this.o.local ?? 1);
    for (const p of live.sort(() => this.r() - 0.5)) {
      if (!p.alive) continue;
      const t = this.target(p, live);
      if (!t) continue;
      const res = await this.wire.exchange(t.id, p.id, p.weights());
      if (!res) continue;
      p.adopt(res.avg);
      p.partner = t.id;
      this.edges.push([p.id, t.id]);
    }
    this.history.push(this.measure());
    if (this.o.publishEvery && this.o.store && this.round % this.o.publishEvery === 0) await this.publish();
  }

  /** Mean weights of the live peers: what the swarm "believes". */
  consensus() {
    const live = this.alive(),
      avg = new Float32Array(live[0]!.weights().length);
    const r = vec();
    for (const p of live) {
      const w = p.weights();
      if (r) r.axpy(avg, w, 1 / live.length);
      else for (let i = 0; i < avg.length; i++) avg[i]! += w[i]! / live.length;
    }
    return avg;
  }

  private measure(): Point {
    const live = this.alive(),
      mean = this.consensus(),
      norm = Math.sqrt(mean.reduce((s, x) => s + x * x, 0)) || 1;
    setWeights(this.evalModel, mean, true);
    const groups: Record<string, number> = {},
      own: Record<string, number> = {};
    for (const g of this.o.groups) {
      const b = this.evalData.get(g.name)!.next();
      groups[g.name] = lossOn(this.evalModel, b);
      const mine = live.filter((p) => p.group === g.name);
      own[g.name] = mine.length ? mine.reduce((s, p) => s + lossOn(p.model, b), 0) / mine.length : NaN;
    }
    const spread = live.reduce((s, p) => s + Math.sqrt(p.weights().reduce((a, x, i) => a + (x - mean[i]!) ** 2, 0)) / norm, 0) / live.length;
    return { round: this.round, global: Object.values(groups).reduce((a, b) => a + b, 0) / this.o.groups.length, groups, own, spread };
  }

  /** Peers take turns (`publishEvery` rounds each): the one whose turn it is puts a checkpoint of its own weights in the chunk store. */
  async publish() {
    const live = this.alive(),
      p = [...live].sort((a, b) => (a.id < b.id ? -1 : 1))[Math.floor(this.round / this.o.publishEvery!) % live.length]!;
    const sc = await publishCheckpoint(this.o.store!, p.id, p.model, this.round, { tokenizer: "text/bytes", swarm: true });
    this.published.push(sc);
    return sc;
  }
}
