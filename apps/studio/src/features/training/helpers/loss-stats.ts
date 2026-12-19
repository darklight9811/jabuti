/** `step,loss` lines (with a header) to loss values, in order. */
export const parseLossCsv = (csv: string) =>
  csv
    .split("\n")
    .slice(1)
    .map((l) => Number(l.split(",")[1] || NaN))
    .filter(Number.isFinite);

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
/** The value a share `p` of the run is at or below. `sorted` is ascending. */
const at = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;

/** The loss over `parts` equal stretches of the run: how fast it was still falling. Fewer when the run is shorter than that. */
export const stretches = (losses: number[], parts = 10) => {
  const n = Math.min(parts, losses.length);
  return Array.from({ length: n }, (_, i) => {
    const from = Math.floor((i * losses.length) / n),
      to = Math.floor(((i + 1) * losses.length) / n);
    return { from, to: to - 1, mean: mean(losses.slice(from, to)) };
  });
};

export const lossStats = (losses: number[]) => {
  const sorted = [...losses].sort((a, b) => a - b),
    avg = mean(losses),
    tail = losses.slice(-Math.ceil(losses.length / 10)),
    head = losses.slice(0, Math.ceil(losses.length / 10)),
    before = losses.slice(-2 * tail.length, -tail.length);
  return {
    steps: losses.length,
    first: losses[0]!,
    last: losses.at(-1)!,
    min: sorted[0]!,
    minStep: losses.indexOf(sorted[0]!),
    max: sorted.at(-1)!,
    mean: avg,
    median: at(sorted, 0.5),
    p10: at(sorted, 0.1),
    p90: at(sorted, 0.9),
    deviation: Math.sqrt(mean(losses.map((x) => (x - avg) ** 2))),
    /** mean of the last tenth, against the first tenth */
    end: mean(tail),
    drop: 1 - mean(tail) / mean(head),
    /** how much the last tenth improved on the one before it; near 0 means the run has flattened out */
    lateDrop: before.length ? 1 - mean(tail) / mean(before) : 0,
  };
};

/** Counts of losses in `bins` equal ranges from the lowest to the highest. */
export const histogram = (losses: number[], bins = 20) => {
  const min = losses.reduce((a, b) => Math.min(a, b)),
    max = losses.reduce((a, b) => Math.max(a, b)),
    width = (max - min) / bins || 1,
    out = Array.from({ length: max > min ? bins : 1 }, (_, i) => ({ from: min + i * width, to: min + (i + 1) * width, count: 0 }));
  for (const x of losses) out[Math.min(out.length - 1, Math.floor((x - min) / width))]!.count++;
  return out;
};
