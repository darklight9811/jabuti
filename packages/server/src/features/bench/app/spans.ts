export interface Span {
  name: string;
  start: number;
  dur: number;
  track: string;
}
export interface Stat {
  n: number;
  sum: number;
  min: number;
  max: number;
  last: number;
}

/** Process-wide tracer. Cheap enough to leave on (two performance.now() calls per span). */
class Tracer {
  enabled = true;
  track = "main";
  spans: Span[] = [];
  readonly max = 20_000;
  totals = new Map<string, Stat>();
  counters = new Map<string, number>();
  readonly t0 = performance.now();

  private rec(name: string, start: number) {
    const dur = performance.now() - start;
    this.observe(`span:${name}`, dur);
    this.spans.push({ name, start: start - this.t0, dur, track: this.track });
    if (this.spans.length > this.max) this.spans.splice(0, this.max / 2);
  }

  span<T>(name: string, fn: () => T): T {
    if (!this.enabled) return fn();
    const s = performance.now();
    try {
      return fn();
    } finally {
      this.rec(name, s);
    }
  }

  async spanAsync<T>(name: string, fn: () => Promise<T>): Promise<T> {
    if (!this.enabled) return fn();
    const s = performance.now();
    try {
      return await fn();
    } finally {
      this.rec(name, s);
    }
  }

  /** Record time measured elsewhere (e.g. split a wait out of a round trip). */
  add(name: string, ms: number) {
    if (!this.enabled) return;
    this.observe(`span:${name}`, ms);
    this.spans.push({ name, start: performance.now() - this.t0 - ms, dur: ms, track: this.track });
  }

  count(name: string, n = 1) {
    this.counters.set(name, (this.counters.get(name) ?? 0) + n);
  }

  /** Record a sample (staleness, rtt, ...): keeps n/sum/min/max/last. */
  observe(name: string, v: number) {
    const t = this.totals.get(name);
    if (!t) this.totals.set(name, { n: 1, sum: v, min: v, max: v, last: v });
    else {
      t.n++;
      t.sum += v;
      t.min = Math.min(t.min, v);
      t.max = Math.max(t.max, v);
      t.last = v;
    }
  }

  reset() {
    this.spans = [];
    this.totals.clear();
    this.counters.clear();
  }

  snapshot() {
    const phases: Record<string, Stat> = {},
      stats: Record<string, Stat> = {};
    for (const [k, v] of this.totals) (k.startsWith("span:") ? phases : stats)[k.startsWith("span:") ? k.slice(5) : k] = { ...v };
    const m = process.memoryUsage();
    return { phases, stats, counters: Object.fromEntries(this.counters), uptimeMs: performance.now() - this.t0, memory: { rss: m.rss, heapUsed: m.heapUsed } };
  }
}

export const bench = new Tracer();
export type Snapshot = ReturnType<Tracer["snapshot"]>;

/** Chrome trace / Perfetto: open at ui.perfetto.dev or chrome://tracing. One row (tid) per track. */
export const chromeTrace = (spans: Span[]) => {
  const tids = new Map<string, number>();
  return {
    traceEvents: spans.map((s) => ({ name: s.name, ph: "X", ts: s.start * 1000, dur: s.dur * 1000, pid: 1, tid: tids.get(s.track) ?? (tids.set(s.track, tids.size + 1), tids.size) })),
    displayTimeUnit: "ms",
  };
};
