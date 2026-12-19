import type { Db, Result } from "../io/store.ts";

/** Which suite a result belongs to: by id prefix/family (en/*, code/*, pt/*, cross/*) or the item language it measured. */
export const suiteOf = (r: Result) => {
  const head = r.task.split("/")[0]!;
  return ["pt", "en", "code", "cross"].includes(head) ? head : r.family === "culture" || r.family === "safety" ? "pt" : "other";
};

const higherBetter = (r: Result) => r.metric !== "ppl";
/** Relative quality change vs base, positive = better; ppl is inverted so "worse" is always negative. */
const delta = (r: Result, b: Result) => (r.score == null || b.score == null || !b.score ? null : higherBetter(r) ? (r.score - b.score) / Math.abs(b.score) : (b.score - r.score) / Math.abs(b.score));

export interface Row {
  task: string;
  suite: string;
  metric: string;
  base: number | null;
  score: number | null;
  delta: number | null;
  regressed: boolean;
}

/** Compare a checkpoint to its base on every task they share. A task regresses when it gets worse by more than `threshold` (relative, e.g. 0.05 = 5%).
 *  `suites` = mean score per suite for each; `gap` = PT minus EN accuracy-like mean (positive = PT ahead). */
export const compareToBase = (db: Db, ckpt: string, base: string, threshold = 0.05) => {
  const mine = db.results.filter((r) => r.ckpt === ckpt),
    theirs = db.results.filter((r) => r.ckpt === base),
    rows: Row[] = [];
  for (const r of mine) {
    const b = theirs.find((x) => x.task === r.task);
    if (!b) continue;
    const d = delta(r, b);
    rows.push({ task: r.task, suite: suiteOf(r), metric: r.metric, base: b.score, score: r.score, delta: d, regressed: d != null && d < -threshold });
  }
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, c) => a + c, 0) / xs.length : null);
  const suiteMean = (rs: Result[], s: string) => mean(rs.filter((r) => suiteOf(r) === s && r.metric === "acc" && r.score != null).map((r) => r.score!));
  const suites = Object.fromEntries(["pt", "en", "code", "cross"].map((s) => [s, { ckpt: suiteMean(mine, s), base: suiteMean(theirs, s) }]));
  const pt = suites.pt!.ckpt,
    en = suites.en!.ckpt;
  return { rows, suites, gap: pt != null && en != null ? pt - en : null, regressions: rows.filter((r) => r.regressed).map((r) => r.task), threshold, pass: !rows.some((r) => r.regressed) };
};
