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

test("a NaN-sending peer destroys plain averaging (the undefended baseline)", async () => {
  const r = await simulate({ job: demoJob({ steps: 6, aggregator: "plain" }), peers: [peer({ behavior: "nan" }), ...honest(3)] });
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

test("defended by default: NaN and noise attackers are screened out, loss still falls, trust table names them, ledger verifies", async () => {
  const peers = [peer({ behavior: "nan" }), peer({ behavior: "noise" }), ...honest(4)];
  const r = await simulate({ job: demoJob({ steps: 14 }), peers });
  expect(r.damaged).toBe(false);
  expect(r.history.at(-1)!.loss).toBeLessThan(r.history[0]!.loss);
  const bad = Object.entries(r.trust).filter(([, t]) => t.rejected > 0).map(([w]) => w).sort();
  expect(bad).toEqual([r.peers[0]!.id, r.peers[1]!.id].sort());
  expect(r.trust[r.peers[2]!.id]!.rejected).toBe(0);
  expect(r.trust[r.peers[2]!.id]!.score).toBeGreaterThan(0.8);
  expect(r.ledger).toEqual({ entries: 14, valid: true });
}, 60_000);

test("replicas=2: a cheater in a pair is caught by its twin; each step is still computed once per shard", async () => {
  const peers = [peer({ behavior: "noise" }), ...honest(5)]; // shards: (w1,w2) (w3,w4) (w5,w6)
  const r = await simulate({ job: demoJob({ steps: 8, replicas: 2 }), peers });
  expect(r.trust[r.peers[0]!.id]!.rejected).toBeGreaterThan(0);
  expect(r.trust[r.peers[0]!.id]!.last).toContain("replica mismatch");
  expect(r.history.at(-1)!.loss).toBeLessThan(r.history[0]!.loss);
}, 60_000);

test("aggregator tree: root hears from the aggregators only, groups screen their own cheaters, training converges", async () => {
  const peers = [peer({ behavior: "flip" }), ...honest(5)]; // 2 groups of 3
  const r = await simulate({ job: demoJob({ steps: 10 }), peers, tree: 2 });
  expect(r.aggregators).toBe(2);
  expect(r.history.at(-1)!.loss).toBeLessThan(r.history[0]!.loss);
  const ids = Object.keys(r.trust);
  expect(ids.filter((w) => !w.includes("."))).toHaveLength(2); // the root only ever sees w1, w2 (the aggregators)
  expect(r.trust[r.peers[0]!.id]!.rejected).toBeGreaterThan(0); // caught one level down
  expect(r.ledger.valid).toBe(true);
}, 90_000);

const finite = (r: { history: { loss: number }[] }) => r.history.every((h) => Number.isFinite(h.loss));

test("secure aggregation: same training as the plain run (to fixed-point precision), coordinator only ever sees masked data", async () => {
  const run = (secure: boolean) => simulate({ job: demoJob({ steps: 6, privacy: { clip: 1, secure } }), peers: honest(3), timeoutMs: 2000 });
  const [plain, sec] = [await run(false), await run(true)];
  expect(finite(sec)).toBe(true);
  expect(sec.steps).toBe(6);
  sec.history.forEach((h, i) => expect(Math.abs(h.loss - plain.history[i]!.loss)).toBeLessThan(0.02));
  expect(sec.history.at(-1)!.loss).toBeLessThan(sec.history[0]!.loss);
}, 60_000);

test("secure aggregation survives a worker dropping out mid-run (round restarts without it)", async () => {
  const peers = [peer({ latencyMs: 1, leaveAtStep: 2 }), ...honest(3)];
  const r = await simulate({ job: demoJob({ steps: 6, privacy: { clip: 1, secure: true } }), peers, timeoutMs: 150 });
  expect(r.steps).toBe(6);
  expect(finite(r)).toBe(true);
}, 60_000);

test("DP: noise is added, epsilon is reported and grows, and a budget stops training early", async () => {
  const dp = { clip: 1, noise: 1, expected: 3 };
  const full = await simulate({ job: demoJob({ steps: 8, privacy: dp }), peers: honest(3) });
  expect(full.privacy!.rounds).toBe(8);
  expect(full.privacy!.epsilon).toBeGreaterThan(0);
  const capped = await simulate({ job: demoJob({ steps: 50, privacy: { ...dp, maxEpsilon: full.privacy!.epsilon * 0.6 } }), peers: honest(3) });
  expect(capped.steps).toBeLessThan(8);
  expect(capped.steps).toBeGreaterThan(0);
  const quiet = await simulate({ job: demoJob({ steps: 8, privacy: { clip: 1 } }), peers: honest(3) });
  expect(quiet.privacy).toBeNull();
}, 60_000);

test("a job can pick the compute backend; same learning, and the host process backend is restored", async () => {
  const { backend } = await import("../tensor/index.ts");
  const run = (b?: string) => simulate({ job: demoJob({ steps: 5, backend: b }), peers: honest(2) });
  const [c, k] = [await run(), await run("blocked")];
  expect(backend().id).toBe("cpu");
  k.history.forEach((h, i) => expect(Math.abs(h.loss - c.history[i]!.loss)).toBeLessThan(1e-2));
}, 60_000);

test("cost levers through a real job: checkpointing learns identically, bf16 halves traffic, distillation and curriculum run", async () => {
  const run = (o: object) => simulate({ job: demoJob({ steps: 6, ...o }), peers: honest(2) });
  const [base, ck, bf] = [await run({}), await run({ model: { vocab: 256, ctx: 16, dim: 16, heads: 2, layers: 1, checkpoint: true } }), await run({ codec: "bf16" })];
  ck.history.forEach((h, i) => expect(Math.abs(h.loss - base.history[i]!.loss)).toBeLessThan(1e-4));
  expect(bf.bytesPerStep).toBeLessThan(base.bytesPerStep * 0.7);
  expect(bf.history.at(-1)!.loss).toBeLessThan(bf.history[0]!.loss);
  const mixture = { id: "m", entries: [{ source: "t", weight: 1, weightEnd: 0.2, tokenizer: "text/bytes" }] };
  expect((await run({ mixture })).history.at(-1)!.loss).toBeLessThan(base.history[0]!.loss);
  const { mkdtempSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { join } = await import("node:path");
  const { GPT } = await import("../model/index.ts"), { saveCheckpoint } = await import("../training/index.ts");
  const dir = mkdtempSync(join(tmpdir(), "jabuti-kd-")), teacher = join(dir, "t.ckpt");
  await saveCheckpoint(teacher, new GPT({ vocab: 256, ctx: 16, dim: 32, heads: 2, layers: 2 }, 7), 0);
  const kd = await run({ distill: { teacher, alpha: 0.3, temp: 2 } });
  expect(kd.steps).toBe(6);
  expect(Number.isFinite(kd.history.at(-1)!.loss)).toBe(true);
}, 90_000);
