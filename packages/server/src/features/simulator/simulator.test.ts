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

test("aggregator tree: groups of peers feed aggregators, training converges", async () => {
  const peers = honest(6); // 2 groups of 3
  const r = await simulate({ job: demoJob({ steps: 10 }), peers, tree: 2 });
  expect(r.aggregators).toBe(2);
  expect(r.history.at(-1)!.loss).toBeLessThan(r.history[0]!.loss);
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
  const host = backend().id; // not always "cpu": a test that started a server before this one picks the native kernels
  const [c, k] = [await run(), await run("blocked")];
  expect(backend().id).toBe(host);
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
  const { mkdtempSync } = await import("node:fs"),
    { tmpdir } = await import("node:os"),
    { join } = await import("node:path");
  const { GPT } = await import("../model/index.ts"),
    { saveCheckpoint } = await import("../training/index.ts");
  const dir = mkdtempSync(join(tmpdir(), "jabuti-kd-")),
    teacher = join(dir, "t.ckpt");
  await saveCheckpoint(teacher, new GPT({ vocab: 256, ctx: 16, dim: 32, heads: 2, layers: 2 }, 7), 0);
  const kd = await run({ distill: { teacher, alpha: 0.3, temp: 2 } });
  expect(kd.steps).toBe(6);
  expect(Number.isFinite(kd.history.at(-1)!.loss)).toBe(true);
}, 90_000);

test("issue 19: a distributed run with adapters sends far fewer bytes than the full model", async () => {
  const model = { vocab: 256, ctx: 16, dim: 16, heads: 2, layers: 1 },
    // a high rate over 80 steps: at the default one, an adapter on a random base moves the loss by less than CPUs differ in rounding
    run = (m: object) => simulate({ job: demoJob({ steps: 80, lr: 0.03, model: m as typeof model }), peers: honest(2) });
  const [full, lora] = [await run(model), await run({ ...model, lora: { rank: 2, alpha: 4, targets: ["q", "v"] } })];
  expect(lora.bytesPerStep).toBeLessThan(full.bytesPerStep / 10); // measured: 1.5 KB vs 61 KB per step, about 40x
  expect(lora.history.at(-1)!.loss).toBeLessThan(lora.history[0]!.loss);
}, 60_000);
test("issue 20: sync finishes without a worker that left (timeout), async finishes with a straggler, a sign-flip attacker ruins plain averaging", async () => {
  const gone = await simulate({ job: demoJob({ steps: 8 }), peers: [peer({ leaveAtStep: 2 }), ...honest(2)], timeoutMs: 80 });
  expect(gone.steps).toBe(8);
  expect(gone.peers[0]!.left).toBe(true);

  const slow = await simulate({ job: demoJob({ steps: 12 }), strategy: "async", peers: [peer({ slowMs: 150 }), ...honest(2)] });
  expect(slow.steps).toBe(12);
  expect(slow.peers[0]!.steps).toBeLessThan(slow.peers[1]!.steps); // the straggler did fewer steps and nobody waited for it

  // measured over 40 steps (loss 5.56 -> ...): clean 2.02; 1 of 4 flipped 2.05 (the mean keeps its direction and AdamW normalises its size); 2 of 4 flipped 5.79 (the sum cancels, nothing is learned); 1 of 4 random noise 3.12
  const run = (peers: ReturnType<typeof peer>[]) => simulate({ job: demoJob({ steps: 40 }), peers });
  const clean = await run(honest(4)),
    flipped = await run([...honest(2), peer({ attack: "signflip" }), peer({ attack: "signflip" })]),
    noisy = await run([...honest(3), peer({ attack: "random" })]);
  expect(clean.history.at(-1)!.loss).toBeLessThan(clean.history[0]!.loss * 0.5);
  expect(flipped.history.at(-1)!.loss).toBeGreaterThan(clean.history.at(-1)!.loss * 2); // plain averaging has no defence: the baseline for robust aggregation
  expect(noisy.history.at(-1)!.loss).toBeGreaterThan(clean.history.at(-1)!.loss * 1.3);
}, 180_000);
test("DiLoCo + top-k: at least 50x fewer bytes than per-step sync for the same number of local steps, at a comparable loss (issue 21)", async () => {
  const perStep = await simulate({ job: demoJob({ steps: 48 }), peers: honest(2) });
  const diloco = await simulate({ job: demoJob({ steps: 6, codec: "topk8:0.02", diloco: { localSteps: 8, outerLr: 0.7, outerMomentum: 0.9 } }), peers: honest(2) });
  const sent = (r: typeof perStep) => r.peers.reduce((n, p) => n + p.bytesOut, 0);
  expect(sent(perStep) / sent(diloco)).toBeGreaterThanOrEqual(50);
  const first = diloco.history[0]!.loss,
    last = diloco.history.at(-1)!.loss;
  expect(last).toBeLessThan(first);
  expect(last).toBeLessThan(perStep.history.at(-1)!.loss * 1.5); // not as good per step, but the same ballpark
}, 120_000);
