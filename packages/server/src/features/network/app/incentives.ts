// ---------- relay settings and admission ----------
export interface RelaySettings {
  maxMbps: number;
  monthlyCapGB: number;
  maxCircuits: number;
  /** UTC hours [from, to) allowed; undefined = always */ hours?: [number, number];
}
export const defaultSettings: RelaySettings = { maxMbps: 20, monthlyCapGB: 200, maxCircuits: 32 };

export type Refusal = { code: 429 | 507 | 503; why: string };
/** Admission with clear codes so clients fail over fast. `st` is what this relay carried this month / now. */
export const admit = (s: RelaySettings, st: { circuits: number; monthBytes: number; hourUtc: number }): Refusal | null => {
  if (s.hours && !(st.hourUtc >= s.hours[0] && st.hourUtc < s.hours[1])) return { code: 503, why: "outside the relay's hours" };
  if (st.monthBytes >= s.monthlyCapGB * 1e9) return { code: 507, why: "monthly bandwidth cap reached" };
  if (st.circuits >= s.maxCircuits) return { code: 429, why: "relay busy" };
  return null;
};

// ---------- selection ----------
export interface Candidate {
  id: string;
  mbps: number;
  rttMs: number;
  load: number; /* 0..1 */
}
/** Weighted random choice (not argmax) over capacity, latency and low load, so one relay does not become a hot spot. Returns up to `n` distinct relays. */
export const selectRelays = (c: Candidate[], n: number, r: () => number) => {
  const w = (x: Candidate) => (Math.sqrt(x.mbps) * (1 - Math.min(0.95, x.load))) / (1 + x.rttMs / 100);
  const pool = [...c],
    out: Candidate[] = [];
  while (out.length < n && pool.length) {
    const ws = pool.map(w),
      t = ws.reduce((a, b) => a + b, 0);
    if (t <= 0) break;
    let u = r() * t,
      i = 0;
    for (; i < pool.length - 1 && (u -= ws[i]!) > 0; i++);
    out.push(pool.splice(i, 1)[0]!);
  }
  return out;
};

// ---------- fair queuing ----------
export type Class = "control" | "delta" | "bulk";
const WEIGHT: Record<Class, number> = { control: 8, delta: 3, bulk: 1 };
/** Weighted round robin over circuits and priority classes; per-circuit byte cap per round. Bulk is refused outright when a direct/seeder path exists. */
export class FairQueue {
  private q = new Map<string, { cls: Class; bytes: number }[]>();
  constructor(private perCircuitRound = 64 * 1024) {}
  push(circuit: string, cls: Class, bytes: number, directPathExists = false) {
    if (cls === "bulk" && directPathExists) throw new Error("bulk transfers must use a direct or seeder path");
    const l = this.q.get(circuit) ?? [];
    l.push({ cls, bytes });
    this.q.set(circuit, l);
  }
  /** One scheduling round: returns what was sent, in order. */
  round(budget: number) {
    const sent: { circuit: string; cls: Class; bytes: number }[] = [];
    for (const cls of ["control", "delta", "bulk"] as Class[]) {
      let share = (budget * WEIGHT[cls]) / (WEIGHT.control + WEIGHT.delta + WEIGHT.bulk);
      // round robin: one item per circuit per pass, so a busy circuit cannot starve the others (the last item may overshoot the share slightly)
      const used = new Map<string, number>();
      for (let moved = true; moved && share > 0;) {
        moved = false;
        for (const [circuit, items] of this.q) {
          const i = items.findIndex((x) => x.cls === cls);
          if (share <= 0 || i < 0 || (used.get(circuit) ?? 0) >= this.perCircuitRound) continue;
          const [it] = items.splice(i, 1);
          used.set(circuit, (used.get(circuit) ?? 0) + it!.bytes);
          share -= it!.bytes;
          moved = true;
          sent.push({ circuit, cls, bytes: it!.bytes });
        }
      }
      for (const [c, items] of this.q) if (!items.length) this.q.delete(c);
    }
    return sent;
  }
  pending() {
    return [...this.q.values()].reduce((a, l) => a + l.length, 0);
  }
}
