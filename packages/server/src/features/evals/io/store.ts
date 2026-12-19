export type Breakdown = Record<string, Record<string, { n: number; score: number }>>;
/** hash = sha256 of the checkpoint file the numbers came from; breakdown = score by meta field (topic, region, category, lang...); extra = named side metrics. */
export interface Result {
  ckpt: string;
  task: string;
  metric: string;
  score: number | null;
  n: number;
  at: number;
  family?: string;
  hash?: string;
  breakdown?: Breakdown;
  extra?: Record<string, number>;
}
export interface Output {
  ckpt: string;
  task: string;
  prompt: string;
  output: string;
  rating?: number;
}
export interface Db {
  results: Result[];
  outputs: Output[];
}

export const loadDb = async (path: string): Promise<Db> => ((await Bun.file(path).exists()) ? await Bun.file(path).json() : { results: [], outputs: [] });
export const saveDb = (path: string, db: Db) => Bun.write(path, JSON.stringify(db));

/** Fold a run into the db (replacing earlier results for the same ckpt+task). Human tasks score = mean rating, filled in as ratings arrive. */
export const record = (
  db: Db,
  ckpt: string,
  s: { task: string; metric: string; score: number | null; n: number; outputs?: { prompt: string; output: string }[]; family?: string; breakdown?: Breakdown; extra?: Record<string, number> },
  hash?: string,
) => {
  db.results = db.results.filter((r) => !(r.ckpt === ckpt && r.task === s.task));
  db.results.push({
    ckpt,
    task: s.task,
    metric: s.metric,
    score: s.score,
    n: s.n,
    at: Date.now(),
    ...(s.family ? { family: s.family } : {}),
    ...(hash ? { hash } : {}),
    ...(s.breakdown ? { breakdown: s.breakdown } : {}),
    ...(s.extra ? { extra: s.extra } : {}),
  });
  if (s.outputs) {
    db.outputs = db.outputs.filter((o) => !(o.ckpt === ckpt && o.task === s.task));
    db.outputs.push(...s.outputs.map((o) => ({ ckpt, task: s.task, ...o })));
  }
};

export const rate = (db: Db, ckpt: string, task: string, prompt: string, rating: number) => {
  const o = db.outputs.find((x) => x.ckpt === ckpt && x.task === task && x.prompt === prompt);
  if (!o) throw new Error("no such output");
  o.rating = rating;
  const rated = db.outputs.filter((x) => x.ckpt === ckpt && x.task === task && x.rating !== undefined),
    r = db.results.find((x) => x.ckpt === ckpt && x.task === task)!;
  r.score = rated.reduce((a, x) => a + x.rating!, 0) / rated.length;
};
