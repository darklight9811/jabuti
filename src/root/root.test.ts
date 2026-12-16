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
  expect((await fetch(u + "/directory").then((x) => x.json())).length).toBe(1);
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
