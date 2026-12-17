import type { Verdict } from "./strategy.ts";

/** "mean" | "median" (per coordinate) | "trimmed:0.2" (drop 20% from each end per coordinate) | "krum" (take the one gradient closest to its neighbours). */
export const aggregate = (spec: string, gs: Float32Array[]): Float32Array => {
  const n = gs.length, d = gs[0]!.length, [name, arg] = spec.split(":"), out = new Float32Array(d);
  if (name === "mean" || n < 3 && name !== "krum") { for (const g of gs) for (let i = 0; i < d; i++) out[i]! += g[i]! / n; return out; }
  if (name === "krum") {
    const f = Math.max(0, Math.floor((n - 3) / 2)), k = Math.max(1, n - f - 2);
    const dist = gs.map((a) => gs.map((b) => { let s = 0; for (let i = 0; i < d; i++) s += (a[i]! - b[i]!) ** 2; return s; }));
    const score = dist.map((row, i) => row.filter((_, j) => j !== i).sort((x, y) => x - y).slice(0, k).reduce((a, b) => a + b, 0));
    return gs[score.indexOf(Math.min(...score))]!.slice();
  }
  const cut = name === "trimmed" ? Math.min(Math.floor((n - 1) / 2), Math.floor(+(arg ?? 0.2) * n)) : -1, col = new Float32Array(n);
  if (name !== "trimmed" && name !== "median") throw new Error(`unknown aggregator ${spec}`);
  for (let i = 0; i < d; i++) {
    for (let j = 0; j < n; j++) col[j] = gs[j]![i]!;
    col.sort();
    if (cut < 0) out[i] = n % 2 ? col[(n - 1) / 2]! : (col[n / 2 - 1]! + col[n / 2]!) / 2;
    else { let s = 0; for (let j = cut; j < n - cut; j++) s += col[j]!; out[i] = s / (n - 2 * cut); }
  }
  return out;
};

const dist = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += (a[i]! - b[i]!) ** 2; return Math.sqrt(s); };
const norm = (a: Float32Array) => { let s = 0; for (const x of a) s += x * x; return Math.sqrt(s); };
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

/** Job aggregator "plain" = undefended mean (one NaN poisons the model); every other spec screens first. */
/** Decide whose gradient goes into this round, then aggregate. Returns avg = null when nothing trustworthy is left (the round is retried).
 *  1. non-finite -> out. 2. replicas (same shard) must agree; on a mismatch the one farther from the crowd is out, or both when nobody can tell.
 *  3. with >= 3 left: anyone farther from the coordinate-wise median than `outlierFactor` x the typical distance is out (a heuristic; the robust aggregator is the real defence). */
export const screen = (entries: [string, Float32Array][], shardOf: (w: string) => number, spec = "mean", outlierFactor = 4) => {
  if (spec === "plain") return { avg: aggregate("mean", entries.map(([, g]) => g)), verdict: { accepted: entries.map(([w]) => w), rejected: [] } as Verdict }; // no screening at all: the undefended baseline
  const rejected: Verdict["rejected"] = [], reject = (worker: string, reason: string) => rejected.push({ worker, reason });
  let ok = entries.filter(([w, g]) => (g.every(Number.isFinite) ? true : (reject(w, "non-finite values"), false)));
  if (ok.length) {
    const ref = aggregate("median", ok.map(([, g]) => g)), groups = new Map<number, [string, Float32Array][]>();
    for (const e of ok) groups.set(shardOf(e[0]), [...(groups.get(shardOf(e[0])) ?? []), e]);
    for (const grp of groups.values()) {
      if (grp.length < 2) continue;
      const a = grp[0]![1], big = Math.max(...grp.map(([, g]) => norm(g)), 1e-12);
      if (grp.every(([, g]) => dist(a, g) <= 1e-4 * big)) continue; // replicas agree
      const ds = grp.map(([, g]) => dist(g, ref)), best = Math.min(...ds), tie = Math.max(...ds) - best <= 1e-6 * big;
      grp.forEach(([w], i) => { if (tie || ds[i]! > best) { reject(w, tie ? "replica mismatch, cannot tell who" : "replica mismatch"); ok = ok.filter(([x]) => x !== w); } });
    }
  }
  const seen = new Set<number>(), unique = ok.filter(([w]) => !seen.has(shardOf(w)) && seen.add(shardOf(w)));
  let use = unique;
  if (use.length >= 3) {
    const ref = aggregate("median", use.map(([, g]) => g)), ds = use.map(([, g]) => dist(g, ref)), typical = median(ds);
    use = use.filter(([w], i) => ds[i]! <= outlierFactor * typical + 1e-12 || (reject(w, "outlier vs. the crowd"), false));
  }
  const useShards = new Set(use.map(([w]) => shardOf(w))), accepted = ok.filter(([w]) => useShards.has(shardOf(w))).map(([w]) => w);
  for (const [w] of ok) if (!useShards.has(shardOf(w)) && !rejected.some((r) => r.worker === w)) reject(w, "replica of a rejected update");
  return { avg: use.length ? aggregate(spec, use.map(([, g]) => g)) : null, verdict: { accepted, rejected } as Verdict };
};
