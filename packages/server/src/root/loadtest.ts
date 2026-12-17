import { newIdentity, sign } from "../governance/index.ts";
import { answerChallenge, nodeIdOf, Registry } from "../identity/index.ts";
import { Budget } from "./budget.ts";
import { rootLiteHandler } from "./lite.ts";
import { Pipeline } from "./publication.ts";

const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0; };

export interface LoadReport {
  nodes: number; requests: number; errors: number; errorRate: number; wallSec: number; cpuMsPerReq: number; ramMbPerNode: number; rssMb: number;
  p50Ms: number; p95Ms: number; p99Ms: number; bytesOut: number; steady: { requests: number; bytes: number }; release: { requests: number; bytes: number; notModified: number };
}

/** Simulate `nodes` authenticated nodes against the root handler in-process: each logs in (challenge-response) and polls the directory; then a release day where every node fetches the new manifest (jittered over a window, 2nd fetch hits the ETag).
 *  Measures CPU time, RSS growth, latency percentiles and bytes. In-process on purpose: it isolates the root's own cost from the network. */
export const loadTest = async (nodes: number, o: { pollsPerNode?: number } = {}): Promise<LoadReport> => {
  const rootKey = await newIdentity(), reg = new Registry(), pipeline = new Pipeline(rootKey), budget = new Budget({ nodeRps: 1e6, nodeBurst: 1e6, anonRps: 1e6, anonBurst: 1e6, maxInflight: 1e9 });
  reg.policy.quotas.root!.maxChildren = nodes + 10;
  reg.bootstrap(rootKey.publicKey);
  const rootId = nodeIdOf(rootKey.publicKey), { handle } = rootLiteHandler({ reg, pipeline, budget });
  const keys: { id: Awaited<ReturnType<typeof newIdentity>>; node: string }[] = [];
  for (let i = 0; i < nodes; i++) { const id = await newIdentity(), t = reg.invite(rootId, "receiver"); await reg.join(t, id.publicKey, await sign(id, `jabuti-join|${t}`)); keys.push({ id, node: nodeIdOf(id.publicKey) }); }
  pipeline.submit("rel-1", 1, rootId); pipeline.evaluate("rel-1", {}); pipeline.gate("rel-1", { pass: true, failures: [] }); await pipeline.sign("rel-1", [rootId]); pipeline.publish("rel-1");
  Bun.gc(true);
  const rss0 = process.memoryUsage().rss, cpu0 = process.cpuUsage(), t0 = performance.now(), lat: number[] = [];
  let requests = 0, errors = 0, bytes = 0, steadyReq = 0, steadyBytes = 0, relReq = 0, relBytes = 0, notModified = 0;
  const call = async (path: string, init?: RequestInit, tok?: string) => {
    const s = performance.now(), r = await handle(new Request(`http://root${path}`, { ...init, headers: { ...(tok ? { authorization: `Bearer ${tok}` } : {}), ...(init?.headers ?? {}) } }));
    lat.push(performance.now() - s); requests++;
    const text = r.status === 304 ? "" : await r.text();
    bytes += text.length;
    if (r.status >= 400 && r.status !== 404) errors++;
    return { r, text };
  };
  const polls = o.pollsPerNode ?? 3;
  for (const k of keys) {
    const { text: c } = await call("/challenge", { method: "POST" }), { nonce } = JSON.parse(c);
    const { text: l } = await call("/login", { method: "POST", body: JSON.stringify({ node: k.node, nonce, sig: await answerChallenge(k.id, nonce) }) }), tok = JSON.parse(l).token;
    for (let i = 0; i < polls; i++) await call(`/directory?since=${Math.max(0, reg.audit.entries.length - 3)}`, undefined, tok);
  }
  steadyReq = requests; steadyBytes = bytes;
  for (const k of keys) { // release day: first fetch downloads the manifest, a re-check is a 304
    const { r, text } = await call("/manifest?ref=rel-1");
    const etag = r.headers.get("etag")!;
    void text;
    const again = await call("/manifest?ref=rel-1", { headers: { "if-none-match": etag } });
    if (again.r.status === 304) notModified++;
    void k;
  }
  relReq = requests - steadyReq; relBytes = bytes - steadyBytes;
  const cpu = process.cpuUsage(cpu0), cpuMs = (cpu.user + cpu.system) / 1000, rss1 = process.memoryUsage().rss;
  return {
    nodes, requests, errors, errorRate: errors / Math.max(1, requests), wallSec: (performance.now() - t0) / 1000, cpuMsPerReq: cpuMs / requests,
    ramMbPerNode: Math.max(0, rss1 - rss0) / 1e6 / nodes, rssMb: rss1 / 1e6, p50Ms: pct(lat, 50), p95Ms: pct(lat, 95), p99Ms: pct(lat, 99),
    bytesOut: budget.usage.bytesOut, steady: { requests: steadyReq, bytes: steadyBytes }, release: { requests: relReq, bytes: relBytes, notModified },
  };
};
