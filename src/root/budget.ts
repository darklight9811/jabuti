/** Token bucket per key: `rate` tokens/s refill, up to `burst`. */
export class Limiter {
  private b = new Map<string, { t: number; at: number }>();
  constructor(public rate: number, public burst: number, private now = () => Date.now()) {}
  take(key: string, cost = 1) {
    const n = this.now(), s = this.b.get(key) ?? { t: this.burst, at: n };
    s.t = Math.min(this.burst, s.t + ((n - s.at) / 1000) * this.rate); s.at = n;
    const ok = s.t >= cost;
    if (ok) s.t -= cost;
    this.b.set(key, s);
    if (this.b.size > 100_000) for (const [k, v] of this.b) if (n - v.at > 60_000) this.b.delete(k); // forget idle keys
    return ok;
  }
}

export interface Limits {
  /** requests/s and burst per authenticated node */ nodeRps: number; nodeBurst: number;
  /** one shared pool for every unauthenticated caller (so a flood cannot starve known nodes) */ anonRps: number; anonBurst: number;
  /** requests handled at once; beyond it callers are refused with 503 + Retry-After */ maxInflight: number;
  /** bytes served per UTC day, 0 = unlimited; when spent the root only serves cached/304 answers */ bytesPerDay: number;
}
export const defaultLimits: Limits = { nodeRps: 5, nodeBurst: 20, anonRps: 50, anonBurst: 100, maxInflight: 256, bytesPerDay: 0 };

export interface Usage { requests: number; refused: number; bytesOut: number; byNode: Map<string, number>; day: number }

/** Admission control in front of a handler: authenticated token buckets, an anonymous pool, an in-flight cap, a daily byte budget and a degraded (cached, read-only) mode. */
export class Budget {
  limits: Limits;
  degraded = false;
  readonly usage: Usage = { requests: 0, refused: 0, bytesOut: 0, byNode: new Map(), day: 0 };
  private nodes: Limiter; private anon: Limiter; private inflight = 0;
  constructor(limits: Partial<Limits> = {}, private now = () => Date.now()) {
    this.limits = { ...defaultLimits, ...limits };
    this.nodes = new Limiter(this.limits.nodeRps, this.limits.nodeBurst, now);
    this.anon = new Limiter(this.limits.anonRps, this.limits.anonBurst, now);
  }
  set(l: Partial<Limits>) { this.limits = { ...this.limits, ...l }; this.nodes.rate = this.limits.nodeRps; this.nodes.burst = this.limits.nodeBurst; this.anon.rate = this.limits.anonRps; this.anon.burst = this.limits.anonBurst; }
  /** Wrap `handle`. `who` says which node (or undefined = anonymous) a request is from. `cacheable` requests (manifests, directory) are still served in degraded mode. */
  wrap(handle: (req: Request) => Promise<Response> | Response, who: (req: Request) => string | undefined, cacheable: (req: Request) => boolean): (req: Request) => Promise<Response> {
    return async (req) => {
      const u = this.usage, day = Math.floor(this.now() / 86_400_000);
      if (u.day !== day) { u.day = day; u.bytesOut = 0; }
      const node = who(req), refuse = (status: number, why: string, retry = 1) => { u.refused++; return new Response(JSON.stringify({ error: why }), { status, headers: { "retry-after": String(retry), "content-type": "application/json" } }); };
      if (this.degraded && !cacheable(req)) return refuse(503, "root is in read-only cached mode", 30);
      if (this.limits.bytesPerDay && u.bytesOut >= this.limits.bytesPerDay && !cacheable(req)) return refuse(503, "daily bandwidth budget spent", 3600);
      if (!(node ? this.nodes.take(node) : this.anon.take("anon"))) return refuse(429, node ? "node rate limit" : "anonymous pool exhausted");
      if (this.inflight >= this.limits.maxInflight) return refuse(503, "busy", 2);
      this.inflight++;
      try {
        const res = await handle(req);
        u.requests++;
        const len = +(res.headers.get("content-length") ?? 0) || (res.status === 304 ? 0 : 200);
        u.bytesOut += len;
        if (node) u.byNode.set(node, (u.byNode.get(node) ?? 0) + len);
        return res;
      } finally { this.inflight--; }
    };
  }
  top(n = 5) { return [...this.usage.byNode].sort((a, b) => b[1] - a[1]).slice(0, n).map(([node, bytes]) => ({ node, bytes })); }
}

/** Per-node polling delay so a release does not make every node fetch in the same second (thundering herd). Deterministic in the node id. */
export const jitterMs = (nodeId: string, windowMs: number) => { let h = 0; for (const c of nodeId) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % Math.max(1, windowMs); };

// ---------------- cost model ----------------
export interface Workload {
  nodes: number; releasesPerDay: number; manifestBytes: number;
  /** signalling / directory messages per node per hour */ msgsPerNodeHour: number; msgBytes: number;
  /** fraction of manifest fetches served by peers/CDN instead of the root (0..1) */ peerShare: number;
}
export interface Profile { name: string; vcpu: number; ramGb: number; includedTbMonth: number; usdMonth: number; usdPerTb: number }
export const PROFILES: Profile[] = [
  { name: "small VPS (1 vCPU, 1 GB, 1 TB)", vcpu: 1, ramGb: 1, includedTbMonth: 1, usdMonth: 5, usdPerTb: 10 },
  { name: "medium VPS (2 vCPU, 4 GB, 4 TB)", vcpu: 2, ramGb: 4, includedTbMonth: 4, usdMonth: 20, usdPerTb: 8 },
];
/** Calibrated from `loadTest` (per-request CPU ms and per-node RAM): see README for the measurement. */
export const COEF = { cpuMsPerReq: 0.25, ramMbBase: 60, ramKbPerNode: 4 };

export const estimate = (w: Workload, c = COEF) => {
  const dayMsgs = w.nodes * w.msgsPerNodeHour * 24, dayManifest = w.nodes * w.releasesPerDay * (1 - w.peerShare);
  const bytesDay = dayMsgs * w.msgBytes + dayManifest * w.manifestBytes, reqPerSec = (dayMsgs + dayManifest) / 86_400;
  const cpuCores = (reqPerSec * c.cpuMsPerReq) / 1000, ramMb = c.ramMbBase + (w.nodes * c.ramKbPerNode) / 1024;
  const tbMonth = (bytesDay * 30) / 1e12;
  return {
    reqPerSec, bytesDay, tbMonth, cpuCores, ramMb,
    profiles: PROFILES.map((p) => ({ name: p.name, fits: cpuCores < p.vcpu * 0.5 && ramMb < p.ramGb * 1024 * 0.7, usdMonth: p.usdMonth + Math.max(0, tbMonth - p.includedTbMonth) * p.usdPerTb, bandwidthUsedPct: (tbMonth / p.includedTbMonth) * 100 })),
  };
};

export const budgetCheck = (m: { cpuMsPerReq: number; ramMbPerNode: number; p99Ms: number; errorRate: number }, max = { cpuMsPerReq: 2, ramMbPerNode: 0.05, p99Ms: 250, errorRate: 0.01 }) => {
  const f: string[] = [];
  if (m.cpuMsPerReq > max.cpuMsPerReq) f.push(`CPU per request ${m.cpuMsPerReq.toFixed(3)} ms > ${max.cpuMsPerReq}`);
  if (m.ramMbPerNode > max.ramMbPerNode) f.push(`RAM per node ${m.ramMbPerNode.toFixed(4)} MB > ${max.ramMbPerNode}`);
  if (m.p99Ms > max.p99Ms) f.push(`p99 ${m.p99Ms.toFixed(1)} ms > ${max.p99Ms}`);
  if (m.errorRate > max.errorRate) f.push(`error rate ${(m.errorRate * 100).toFixed(2)}% > ${max.errorRate * 100}%`);
  return { pass: !f.length, failures: f };
};
