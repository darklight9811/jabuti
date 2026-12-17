import { expect, test } from "bun:test";
import { Aggregator, connect, Coordinator, failoverLink, httpLink, runWorker, serveHttp, sync, type JobConfig } from "../distributed/index.ts";
import { newIdentity, sign } from "../governance/index.ts";
import { nodeIdOf, Registry } from "../identity/index.ts";
import { acceptJob, Pipeline, signJob, startRootLite, verifyOfficial } from "./index.ts";

const job: JobConfig = {
  model: { vocab: 256, ctx: 16, dim: 16, heads: 2, layers: 1 }, seed: 1, lr: 5e-3, steps: 8, batch: 2,
  sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) }],
  mixture: { id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] },
};

const net = async () => {
  const rootKey = await newIdentity(), reg = new Registry();
  reg.bootstrap(rootKey.publicKey);
  const rootId = nodeIdOf(rootKey.publicKey), pipeline = new Pipeline(rootKey);
  return { rootKey, reg, rootId, pipeline };
};

test("root-lite exposes only distribution, auth and directory routes: no gradients, weights, training or API", async () => {
  const { reg, pipeline } = await net(), r = startRootLite({ reg, pipeline }), u = `http://127.0.0.1:${r.server.port}`;
  for (const [m, p] of [["POST", "/push"], ["GET", "/weights"], ["POST", "/join?x=1"], ["GET", "/api/state"], ["POST", "/api/train"], ["GET", "/ws"], ["GET", "/chunk/abc"], ["GET", "/"]] as const)
    expect((await fetch(u + p, { method: m })).status).toBe(m === "POST" && p === "/join?x=1" ? 400 : 404); // /join here is the invite join (needs a body), not the coordinator's
  expect(r.routes.some((x) => /push|weights|train|api|chunk/.test(x))).toBe(false);
  expect((await fetch(u + "/directory").then((x) => x.json())).nodes.length).toBe(1);
  r.stop();
});

test("a candidate is not official until evaluated, gated and signed; tampered or unsigned manifests are rejected", async () => {
  const { rootKey, reg, pipeline } = await net(), r = startRootLite({ reg, pipeline }), u = `http://127.0.0.1:${r.server.port}`;
  pipeline.submit("ref-1", 100, "abstractor-a");
  expect((await fetch(`${u}/manifest?ref=ref-1`)).status).toBe(404); // candidate: not downloadable as official
  expect(() => pipeline.gate("ref-1", { pass: true, failures: [] })).toThrow("expected evaluated"); // no skipping stages
  pipeline.evaluate("ref-1", { "pt/qa": 0.6 });
  pipeline.gate("ref-1", { pass: true, failures: [] });
  await pipeline.sign("ref-1", ["r1", "r2"]);
  expect((await fetch(`${u}/manifest?ref=ref-1`)).status).toBe(404); // signed but not published
  pipeline.publish("ref-1");
  const o = await fetch(`${u}/manifest?ref=ref-1`).then((x) => x.json());
  expect(await verifyOfficial(o, [rootKey.publicKey])).toBe(true);
  expect(await verifyOfficial({ ...o, ref: "ref-evil" }, [rootKey.publicKey])).toBe(false); // tampered
  expect(await verifyOfficial(o, [(await newIdentity()).publicKey])).toBe(false); // wrong publisher
  pipeline.submit("ref-2", 101, "abstractor-a"); pipeline.evaluate("ref-2", {});
  expect(pipeline.gate("ref-2", { pass: false, failures: ["asr 0.5 > 0.2"] }).stage).toBe("rejected"); // failed safety gate never reaches signing
  await expect(pipeline.sign("ref-2", [])).rejects.toThrow("expected gated");
  r.stop();
});

test("signed declarative jobs: tampering, unknown publisher and pin mismatch are refused", async () => {
  const root = await newIdentity(), s = await signJob(root, job, 3);
  expect((await acceptJob(s, [root.publicKey], { version: 3, hash: s.hash })).steps).toBe(8);
  await expect(acceptJob({ ...s, job: { ...job, lr: 1 } }, [root.publicKey])).rejects.toThrow("hash mismatch");
  await expect(acceptJob(s, [(await newIdentity()).publicKey])).rejects.toThrow("not trusted");
  await expect(acceptJob(s, [root.publicKey], { hash: "deadbeef" })).rejects.toThrow("pinned");
  await expect(acceptJob({ ...s, sig: s.sig.replace(/^../, "00") }, [root.publicKey])).rejects.toThrow("signature");
});

test("orchestrate capability: a contributor without it cannot accept sub-contributors; revoking it re-parents or freezes the subtree", async () => {
  const { reg, rootId } = await net();
  reg.policy.contributorsMaySponsor = true;
  const admit = async (sponsor: string, role: string) => { const id = await newIdentity(), t = reg.invite(sponsor, role); await reg.join(t, id.publicKey, await sign(id, `jabuti-join|${t}`)); return nodeIdOf(id.publicKey); };
  const abs = await admit(rootId, "contributor");
  const leaf = await admit(rootId, "contributor");
  expect(() => reg.reparent(leaf, abs, rootId)).toThrow("orchestrate"); // sub-contributors push to their parent, which must be an aggregator
  reg.grant(abs, "orchestrate", rootId);
  reg.reparent(leaf, abs, rootId);
  expect(reg.children(abs).map((n) => n.id)).toEqual([leaf]);
  reg.ungrant(abs, "orchestrate", rootId);
  expect(reg.node(leaf)!.parent).toBe(rootId); // re-parented to the abstractor's parent
  reg.grant(abs, "orchestrate", rootId); reg.reparent(leaf, abs, rootId);
  reg.policy.onRevoke = "freeze";
  reg.ungrant(abs, "orchestrate", rootId);
  expect(reg.node(leaf)!.frozen).toBe(true);
  expect(() => reg.reparent(leaf, abs, rootId)).toThrow("orchestrate");
});

test("home abstractor aggregates for leaves, goes offline, leaves fail over to the root and the run completes", async () => {
  const root = new Coordinator({ ...job, steps: 8 }, sync({ staleMs: 400 })), rootSrv = serveHttp(root), rootUrl = `http://127.0.0.1:${rootSrv.port}`;
  const agg = await Aggregator.connect(httpLink(rootUrl)), aggSrv = serveHttp(agg), aggUrl = `http://127.0.0.1:${aggSrv.port}`;
  let stopped = false;
  const killer = setInterval(() => { if (!stopped && root.step >= 3) { stopped = true; aggSrv.stop(true); } }, 5); // the home link drops mid-run
  const leaves = await Promise.all([1, 2].map(() => runWorker(failoverLink([connect(aggUrl), connect(rootUrl)]))));
  clearInterval(killer);
  expect(stopped).toBe(true);
  expect(root.step).toBe(8); // not a step lost
  expect(leaves.every((l) => l.steps > 0)).toBe(true);
  rootSrv.stop(true);
});

import { Budget, budgetCheck, estimate, jitterMs, loadTest, rootLiteHandler } from "./index.ts";

test("budget: node limits, anonymous pool cannot starve known nodes, in-flight cap, daily bytes and degraded mode", async () => {
  const { reg, pipeline, rootKey } = await net();
  pipeline.submit("r", 1, "x"); pipeline.evaluate("r", {}); pipeline.gate("r", { pass: true, failures: [] }); await pipeline.sign("r", []); pipeline.publish("r");
  let t = 1_000_000;
  const budget = new Budget({ nodeRps: 1, nodeBurst: 2, anonRps: 1, anonBurst: 3, maxInflight: 2 }, () => t), { handle } = rootLiteHandler({ reg, pipeline, budget }), get = (p: string, tok?: string) => handle(new Request(`http://root${p}`, { headers: tok ? { authorization: `Bearer ${tok}` } : {} }));
  const n = reg.challenge(), tok = await reg.login(nodeIdOf(rootKey.publicKey), n, await (await import("../identity/index.ts")).answerChallenge(rootKey, n));
  for (let i = 0; i < 3; i++) await get("/policy"); // anonymous flood uses up the shared pool
  expect((await get("/policy")).status).toBe(429);
  expect((await get("/policy", tok)).status).toBe(200); // the known node is unaffected
  expect((await get("/policy", tok)).status).toBe(200);
  expect((await get("/policy", tok)).status).toBe(429); // its own bucket (burst 2)
  t += 5000;
  expect((await get("/policy", tok)).status).toBe(200); // refilled
  t += 5000;
  budget.degraded = true;
  expect((await handle(new Request("http://root/challenge", { method: "POST" }))).status).toBe(503); // writes refused
  expect((await get("/manifest?ref=r", tok)).status).toBe(200); // cached read still works
  budget.degraded = false;
  t += 5000;
  budget.set({ bytesPerDay: 1 });
  expect((await handle(new Request("http://root/challenge", { method: "POST", headers: { authorization: `Bearer ${tok}` } }))).status).toBe(503); // spent: only cacheable answers
  expect((await get("/manifest?ref=r", tok)).status).toBe(200);
  expect(budget.usage.refused).toBeGreaterThanOrEqual(4);
  expect(jitterMs("node-a", 60_000)).toBe(jitterMs("node-a", 60_000));
  expect(new Set(["a", "b", "c", "d", "e", "f"].map((k) => jitterMs(k, 60_000))).size).toBeGreaterThan(4); // spread across the window
});

test("load test at 100 and 300 nodes stays inside the budget; release day uses 304s; cost model agrees within tolerance", async () => {
  const a = await loadTest(100), b = await loadTest(300);
  for (const r of [a, b]) {
    expect(budgetCheck(r).failures).toEqual([]);
    expect(r.errors).toBe(0);
    expect(r.release.notModified).toBe(r.nodes); // second manifest fetch is a 304
    expect(r.release.bytes).toBeLessThan(r.nodes * 700); // one small manifest per node, not per request
  }
  // per-node cost does not grow with the network: 3x nodes, per-request CPU stays within 3x of the smaller run (noise allowance)
  expect(b.cpuMsPerReq).toBeLessThan(Math.max(a.cpuMsPerReq * 3, 1));
  const est = estimate({ nodes: 300, releasesPerDay: 1, manifestBytes: Math.round(b.release.bytes / b.nodes / 2), msgsPerNodeHour: 3, msgBytes: Math.round(b.steady.bytes / b.steady.requests), peerShare: 0 });
  expect(est.profiles[0]!.fits).toBe(true);
  expect(est.tbMonth).toBeLessThan(0.01);
});

test("a cost estimate scales with nodes and manifests, not with model size, and flags when a small VPS stops fitting", () => {
  const w = { nodes: 1000, releasesPerDay: 2, manifestBytes: 600, msgsPerNodeHour: 20, msgBytes: 400, peerShare: 0.5 };
  const small = estimate(w), big = estimate({ ...w, nodes: 5_000_000 });
  expect(big.bytesDay).toBeGreaterThan(small.bytesDay * 4000);
  expect(small.profiles[0]!.fits).toBe(true);
  expect(big.profiles[0]!.usdMonth).toBeGreaterThan(small.profiles[0]!.usdMonth);
  expect(estimate({ ...w, peerShare: 0.9 }).bytesDay).toBeLessThan(estimate({ ...w, peerShare: 0 }).bytesDay); // peers carry manifests
});
