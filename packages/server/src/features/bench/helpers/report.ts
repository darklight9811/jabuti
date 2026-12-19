import type { Snapshot } from "../app/spans.ts";

export type Kind = "compute" | "data" | "network" | "other";
/** Which phases count as what. net.push on a worker = send + wait for peers/aggregation, i.e. communication-bound time. */
export const kindOf = (name: string): Kind =>
  ["forward", "backward", "optimizer"].includes(name)
    ? "compute"
    : name.startsWith("data.") || name === "tokenize"
      ? "data"
      : name.startsWith("net.") || name === "aggregate" || name === "serialize"
        ? "network"
        : "other";

/** Fraction of busy time per kind, and the verdict. `compute-bound` is the healthy answer. */
export const bottleneck = (phases: Record<string, { sum: number }>) => {
  const by: Record<Kind, number> = { compute: 0, data: 0, network: 0, other: 0 };
  for (const [k, v] of Object.entries(phases)) if (!["step", "job"].includes(k)) by[kindOf(k)] += v.sum; // aggregate spans nest; skip wrappers
  const total = Object.values(by).reduce((a, b) => a + b, 0) || 1;
  const share = Object.fromEntries(Object.entries(by).map(([k, v]) => [k, v / total])) as Record<Kind, number>;
  const top = (Object.entries(share) as [Kind, number][]).filter(([k]) => k !== "other").sort((a, b) => b[1] - a[1])[0]!;
  return { share, verdict: top[1] > 0.5 ? `${top[0]}-bound` : "balanced", ms: by };
};

export const rates = (s: Snapshot) => {
  const sec = s.uptimeMs / 1000,
    tokens = s.counters.tokens ?? 0,
    steps = s.phases.step?.n ?? s.phases.forward?.n ?? 0;
  return { tokensPerSec: tokens / sec, stepMs: steps ? (s.phases.step?.sum ?? (s.phases.forward?.sum ?? 0) + (s.phases.backward?.sum ?? 0) + (s.phases.optimizer?.sum ?? 0)) / steps : 0 };
};
