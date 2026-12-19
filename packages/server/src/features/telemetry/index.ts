import type { Coordinator } from "../distributed/index.ts";

/**
 * Anonymous run statistics, sent to the leaderboard (apps/leaderboard) when the owner opted in.
 * Only numbers and fixed labels: no account, machine, path, or user-chosen name (mixture, source, tokenizer) is ever included. Public Hugging Face dataset ids are.
 */
export interface RunStats {
  tokenizer: "bytes" | "bpe" | "other";
  vocab: number;
  ctx: number;
  dim: number;
  heads: number;
  layers: number;
  batch: number;
  lr: number;
  steps: number;
  workers: number;
  backend: string;
  strategy: "sync" | "async";
  codec: string;
  localSteps: number;
  lora: number;
  resumed: boolean;
  distill: boolean;
  dp: boolean;
  firstLoss: number;
  finalLoss: number;
  minLoss: number;
  seconds: number;
  /** Public Hugging Face ids of the data, copied or streamed; `otherData` when something else was mixed in (never named). */
  datasets: string[];
  otherData: boolean;
  /** Workers that joined beyond the ones the host started itself: other people lending a hand. */
  helpers: number;
}

/** A Hugging Face dataset id, also what the leaderboard accepts and prints. */
export const isDatasetId = (v: unknown): v is string => typeof v === "string" && v.length <= 96 && /^[\w.-]+(\/[\w.-]+)?$/.test(v);

/** A finished run as the leaderboard sees it; `resumed` means it started from an existing model, so its loss is not comparable to one from scratch. */
export const summarize = (c: Pick<Coordinator, "job" | "history" | "step" | "startedAt" | "workers">, o: { tokenizer: string; strategy: string; resumed: boolean; local: number }): RunStats | null => {
  const losses = c.history.map((h) => h.loss),
    j = c.job,
    m = j.model;
  if (!losses.length || !losses.every(Number.isFinite)) return null;
  const tail = losses.slice(-Math.max(1, Math.min(50, Math.ceil(losses.length / 10))));
  const used = j.mixture.entries
    .filter((e) => e.weight > 0 || (e.weightEnd ?? 0) > 0)
    .map((e) => {
      const s = j.sources.find((x) => x.id === e.source),
        id = s?.kind === "huggingface" ? s.dataset : s?.origin?.match(/^huggingface:(\S+)/)?.[1];
      return isDatasetId(id) ? id : undefined;
    });
  return {
    datasets: [...new Set(used.filter((x) => x !== undefined))].sort().slice(0, 16),
    otherData: used.includes(undefined),
    tokenizer: o.tokenizer === "text/bytes" ? "bytes" : j.tokenizers?.some((t) => t.id === o.tokenizer && t.kind === "bpe") ? "bpe" : "other", // a custom tokenizer's id is the user's own words
    vocab: m.vocab,
    ctx: j.window ?? m.ctx,
    dim: m.dim,
    heads: m.heads,
    layers: m.layers,
    batch: j.batch,
    lr: j.lr,
    steps: c.step,
    workers: Math.max(1, c.workers.size),
    helpers: Math.max(0, c.workers.size - o.local),
    backend: j.backend ?? "cpu",
    strategy: o.strategy === "async" ? "async" : "sync",
    codec: j.codec ?? "f32",
    localSteps: j.diloco?.localSteps ?? 1,
    lora: m.lora?.rank ?? 0,
    resumed: o.resumed,
    distill: !!j.distill,
    dp: !!j.privacy?.noise,
    firstLoss: losses[0]!,
    finalLoss: tail.reduce((a, b) => a + b, 0) / tail.length,
    minLoss: losses.reduce((a, b) => Math.min(a, b)),
    seconds: Math.round((c.history.at(-1)!.at - c.startedAt) / 1000),
  };
};

/** The public leaderboard (apps/leaderboard). */
export const LEADERBOARD = "https://highscore-prod.apps.upuai.cloud";

/** Send it, or not: never fails the run. JABUTI_STATS_URL points somewhere else; set it empty to keep everything on this machine. */
export const report = async (share: boolean, stats: RunStats | null, url = process.env.JABUTI_STATS_URL ?? LEADERBOARD) => {
  if (!share || !stats || !url) return false;
  return fetch(`${url.replace(/\/+$/, "")}/runs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(stats), signal: AbortSignal.timeout(10_000) }).then(
    (r) => r.ok,
    () => false,
  );
};
