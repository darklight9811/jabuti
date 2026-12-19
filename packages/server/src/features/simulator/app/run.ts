import { Aggregator, asynchronous, Coordinator, runWorker, sync, type JobConfig, type Node, type Strategy } from "../../distributed/index.ts";
import { backend, rng, setBackend } from "../../tensor/index.ts";
import { simLink, type PeerStats } from "../domain/link.ts";
import { peer, type PeerProfile } from "../domain/profile.ts";

export interface SimOpts {
  job: JobConfig;
  strategy?: "sync" | "async" | Strategy;
  peers: PeerProfile[];
  /** a lost push is noticed after this long; also how long sync waits for a silent peer */
  timeoutMs?: number;
  seed?: number;
  /** Put this many aggregator nodes between the peers and the coordinator (peers are dealt out round-robin). */
  tree?: number;
}

export const makeStrategy = (s: SimOpts["strategy"], staleMs: number): Strategy => (typeof s === "object" ? s : s === "async" ? asynchronous() : sync({ staleMs }));

export interface SimReport {
  steps: number;
  wallMs: number;
  finalLoss: number;
  damaged: boolean;
  strategy: string;
  history: { step: number; loss: number }[];
  peers: PeerStats[];
  bytesPerStep: number;
  aggregators: number;
  /** DP budget spent (null without noise) */
  privacy: { epsilon: number; delta: number; rounds: number } | null;
}

/** Real training in-process: a real Coordinator and real workers, over links that misbehave on purpose. Compute shares one CPU, so read results as protocol behaviour (loss, bytes, stalls under latency), not as parallel speedup. */
export const simulate = async ({ job, strategy = "sync", peers, timeoutMs = 300, seed = 1, tree = 0 }: SimOpts): Promise<SimReport> => {
  const prevBackend = backend(); // a job may switch the backend; do not leave the host process on it
  const r = rng(seed),
    strat = makeStrategy(strategy, timeoutMs * 2),
    g = tree > 1 ? Math.min(tree, peers.length) : 0;
  const c = new Coordinator(job, strat);
  const stats: PeerStats[] = peers.map((p) => ({ id: "", steps: 0, bytesOut: 0, bytesIn: 0, drops: 0, left: false }));
  const aggs: Aggregator[] = [];
  for (let i = 0; i < g; i++) aggs.push(await Aggregator.connect(simLink(c, peer(), r, timeoutMs, { id: "", steps: 0, bytesOut: 0, bytesIn: 0, drops: 0, left: false }), { staleMs: timeoutMs * 2 }));
  const t0 = performance.now();
  await Promise.allSettled(peers.map((p, i) => runWorker(simLink((g ? aggs[i % g]! : c) as Node, p, r, timeoutMs, stats[i]!))));
  setBackend(prevBackend);
  const wallMs = performance.now() - t0,
    tail = c.history.slice(-5),
    finalLoss = tail.reduce((a, h) => a + h.loss, 0) / Math.max(1, tail.length);
  const bytes = stats.reduce((n, s) => n + s.bytesOut, 0);
  return {
    steps: c.step,
    wallMs,
    finalLoss,
    damaged: !Number.isFinite(finalLoss) || c.history.length === 0,
    strategy: strat.id,
    history: c.history.map((h) => ({ step: h.step, loss: h.loss })),
    peers: stats,
    bytesPerStep: c.step ? bytes / c.step : 0,
    aggregators: g,
    privacy: job.privacy?.noise ? { epsilon: c.accountant.epsilon, delta: c.accountant.delta, rounds: c.accountant.rounds } : null,
  };
};

/** Same job at several peer counts (identical per-peer profile). */
export const scaling = async (o: Omit<SimOpts, "peers"> & { counts: number[]; profile?: Partial<PeerProfile> }) => {
  const rows = [];
  for (const n of o.counts) {
    const rep = await simulate({ ...o, peers: Array.from({ length: n }, () => peer(o.profile)) });
    rows.push({ peers: n, wallMs: rep.wallMs, steps: rep.steps, finalLoss: rep.finalLoss, bytesPerStep: rep.bytesPerStep, stepsPerSec: rep.steps / (rep.wallMs / 1000) });
  }
  return rows;
};

/** A tiny, fast job for tests and the studio demo. */
export const demoJob = (o: Partial<JobConfig> = {}): JobConfig => ({
  model: { vocab: 256, ctx: 16, dim: 16, heads: 2, layers: 1 },
  seed: 1,
  lr: 5e-3,
  steps: 12,
  batch: 2,
  sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc ".repeat(60) }],
  mixture: { id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] },
  ...o,
});
