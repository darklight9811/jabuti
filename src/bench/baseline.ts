export type Metrics = Record<string, { value: number; better: "higher" | "lower" }>;

/** Regressions beyond `tolerance` (0.3 = 30% worse). Shared CI machines are noisy, so keep it generous. */
export const regressions = (base: Metrics, cur: Metrics, tolerance = 0.3) =>
  Object.entries(base).flatMap(([k, b]) => {
    const c = cur[k];
    if (!c) return [];
    const change = c.better === "higher" ? (b.value - c.value) / b.value : (c.value - b.value) / b.value;
    return change > tolerance ? [{ metric: k, base: b.value, current: c.value, worsePct: Math.round(change * 100) }] : [];
  });

export const loadBaseline = async (path: string): Promise<Metrics | null> => ((await Bun.file(path).exists()) ? await Bun.file(path).json() : null);
export const saveBaseline = (path: string, m: Metrics) => Bun.write(path, JSON.stringify(m, null, 2));
