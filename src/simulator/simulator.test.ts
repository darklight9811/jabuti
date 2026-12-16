import { expect, test } from "bun:test";
import { demoJob, peer, scaling, simulate } from "./index.ts";

const honest = (n: number, p = {}) => Array.from({ length: n }, () => peer(p));

test("20 honest peers with latency train one model together", async () => {
  const r = await simulate({ job: demoJob({ steps: 8 }), peers: honest(20, { latencyMs: 5, jitterMs: 5 }) });
  expect(r.steps).toBe(8);
  expect(r.peers.length).toBe(20);
  expect(r.peers.every((p) => p.steps >= 8 || p.left)).toBe(true);
  expect(r.history.at(-1)!.loss).toBeLessThan(r.history[0]!.loss);
  expect(r.damaged).toBe(false);
}, 30_000);

test("lossy links: pushes are dropped, training still completes", async () => {
  const r = await simulate({ job: demoJob({ steps: 8 }), peers: honest(4, { dropRate: 0.3 }), timeoutMs: 60 });
  expect(r.steps).toBe(8);
  expect(r.peers.reduce((n, p) => n + p.drops, 0)).toBeGreaterThan(0);
}, 30_000);

test("a peer that leaves does not stall the run (async)", async () => {
  const r = await simulate({ job: demoJob({ steps: 10 }), strategy: "async", peers: [peer({ leaveAtStep: 2 }), ...honest(2)] });
  expect(r.steps).toBe(10);
  expect(r.peers[0]!.left).toBe(true);
}, 30_000);

test("a NaN-sending peer destroys plain averaging (the case robust aggregation must fix)", async () => {
  const r = await simulate({ job: demoJob({ steps: 6 }), peers: [peer({ behavior: "nan" }), ...honest(3)] });
  expect(r.damaged).toBe(true);
}, 30_000);

test("scaling: bytes per step grow with the peer count", async () => {
  const rows = await scaling({ job: demoJob({ steps: 4 }), counts: [1, 4], profile: { latencyMs: 2 } });
  expect(rows[1]!.bytesPerStep).toBeGreaterThan(rows[0]!.bytesPerStep * 3);
}, 30_000);

test("compressed payloads: int8 and top-k+int8 cut traffic, training still converges (error feedback)", async () => {
  const run = (codec: string) => simulate({ job: demoJob({ steps: 20, codec }), peers: honest(3) });
  const [f, i8, tk] = [await run("f32"), await run("int8"), await run("topk8:0.1")];
  expect(i8.bytesPerStep).toBeLessThan(f.bytesPerStep * 0.3);
  expect(tk.bytesPerStep).toBeLessThan(f.bytesPerStep * 0.2);
  for (const r of [f, i8, tk]) expect(r.history.at(-1)!.loss).toBeLessThan(r.history[0]!.loss);
}, 60_000);

test("local steps (DiLoCo): 4x fewer pushes for the same number of local steps, still learns", async () => {
  const every = await simulate({ job: demoJob({ steps: 24 }), peers: honest(2) });
  const local = await simulate({ job: demoJob({ steps: 6, diloco: { localSteps: 4, outerLr: 0.7, outerMomentum: 0.9 } }), peers: honest(2) });
  expect(local.steps).toBe(6);
  const bytes = (r: typeof every) => r.peers.reduce((n, p) => n + p.bytesOut, 0);
  expect(bytes(local)).toBeLessThan(bytes(every) * 0.35);
  expect(local.history.at(-1)!.loss).toBeLessThan(local.history[0]!.loss);
}, 60_000);
