import { expect, test } from "bun:test";
import { GPT } from "../model/index.ts";
import { cpu, policyLoss, setBackend, Tensor, tokenLogprobs, useBackend } from "../tensor/index.ts";
import { nativeAvailable } from "../tensor/app/native.ts";
import { Grpo } from "./index.ts";

const N = 6,
  V = 7,
  rnd = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const setup = (seed = 1) => {
  const r = rnd(seed),
    logits = Float32Array.from({ length: N * V }, () => (r() - 0.5) * 3),
    targets = Int32Array.from({ length: N }, () => Math.floor(r() * V));
  const lp = tokenLogprobs(new Tensor(logits, [N, V]), targets);
  return {
    logits,
    targets,
    lp,
    adv: Float32Array.from({ length: N }, (_, i) => (i % 2 ? -1 : 1) * (0.4 + r())),
    ref: Float32Array.from(lp, (v) => v + (r() - 0.5)),
    w: Float32Array.from({ length: N }, (_, i) => (i === 4 ? 0 : 1 / 5)),
  };
};
const grad = (logits: Float32Array, targets: Int32Array, tok: Parameters<typeof policyLoss>[2], eps = 0.2, beta = 0.04) => {
  const t = new Tensor(logits, [N, V], true),
    { loss, kl, clipFrac } = policyLoss(t, targets, tok, eps, beta);
  loss.backward();
  return { value: loss.data[0]!, grad: t.grad!, kl, clipFrac };
};

test("the policy-loss gradient matches finite differences (on the policy's own samples, with a KL leash)", () => {
  setBackend(cpu);
  const { logits, targets, lp, adv, ref, w } = setup(),
    tok = { old: lp, ref, adv, w },
    { grad: g } = grad(logits, targets, tok);
  for (const i of [0, 8, 15, 23, 30, 41]) {
    const eps = 1e-2,
      up = Float32Array.from(logits),
      dn = Float32Array.from(logits);
    up[i]! += eps;
    dn[i]! -= eps;
    const fd = (grad(up, targets, tok).value - grad(dn, targets, tok).value) / (2 * eps);
    expect(Math.abs(fd - g[i]!)).toBeLessThan(1e-3 + 0.02 * Math.abs(fd));
  }
  expect(g.slice(4 * V, 5 * V).every((v) => v === 0)).toBe(true); // a masked token (weight 0) gets nothing
});

test("the clip stops an update that has already gone far enough, in the direction it was going, and only there", () => {
  setBackend(cpu);
  const { logits, targets, lp, w } = setup(3),
    ones = new Float32Array(N).fill(1),
    zeros = new Float32Array(N);
  const noKl = (old: Float32Array, adv: Float32Array) => grad(logits, targets, { old, ref: lp, adv, w }, 0.2, 0);
  const lower = Float32Array.from(lp, (v) => v - 1); // the policy now makes these tokens e times likelier than when sampled: ratio 2.7 > 1.2
  const higher = Float32Array.from(lp, (v) => v + 1); // ratio 0.37 < 0.8
  expect(noKl(lower, ones).grad.every((v) => v === 0)).toBe(true); // A > 0 and ratio above 1 + eps: nothing left to gain
  expect(
    noKl(
      lower,
      ones.map((v) => -v),
    ).grad.some((v) => v !== 0),
  ).toBe(true); // A < 0 and ratio above: still pushed down
  expect(
    noKl(
      higher,
      ones.map((v) => -v),
    ).grad.every((v) => v === 0),
  ).toBe(true); // A < 0 and ratio below 1 - eps: done
  expect(noKl(higher, ones).grad.some((v) => v !== 0)).toBe(true);
  expect(noKl(lp, zeros).grad.every((v) => v === 0)).toBe(true); // no advantage, no KL: no signal
  expect(noKl(lower, ones).clipFrac).toBeCloseTo(1, 5);
});

test("the KL penalty pulls the policy back toward the reference, and is zero when they agree", () => {
  setBackend(cpu);
  const { logits, targets, lp, w } = setup(5),
    zeros = new Float32Array(N);
  expect(grad(logits, targets, { old: lp, ref: lp, adv: zeros, w }, 0.2, 1).kl).toBeCloseTo(0, 6);
  const ref = Float32Array.from(lp, (v) => v + 0.7),
    { grad: g, kl } = grad(logits, targets, { old: lp, ref, adv: zeros, w }, 0.2, 1);
  expect(kl).toBeGreaterThan(0);
  // reference makes the sampled tokens likelier: the loss falls when their logit rises, so the gradient on the target logit is negative
  for (let n = 0; n < N; n++) if (w[n]) expect(g[n * V + targets[n]!]!).toBeLessThan(0);
});

test.skipIf(!nativeAvailable())("native kernels give the cpu's loss and gradient", () => {
  const { logits, targets, lp, adv, ref, w } = setup(7),
    tok = { old: Float32Array.from(lp, (v) => v + 0.1), ref, adv, w };
  setBackend(cpu);
  const want = grad(logits, targets, tok);
  useBackend("native");
  const got = grad(logits, targets, tok);
  setBackend(cpu);
  expect(Math.abs(got.value - want.value)).toBeLessThan(1e-6);
  want.grad.forEach((v, i) => expect(Math.abs(v - got.grad[i]!)).toBeLessThan(1e-6));
});

test("a policy trained with a checker as the only reward learns the answer, without a critic", () => {
  setBackend(cpu);
  const model = new GPT({ vocab: 10, ctx: 8, dim: 32, heads: 2, layers: 1 }, 2),
    answer = (p: Int32Array) => (p[0]! * 2) % 10;
  const grpo = new Grpo(model, (p, c) => (c[0] === answer(p) ? 1 : 0), { group: 12, maxNew: 2, lr: 5e-3, beta: 0.01, epochs: 2, seed: 4 });
  const prompts = [1, 2, 3, 4].map((k) => Int32Array.of(k)),
    rewards: number[] = [];
  for (let s = 0; s < 45; s++) rewards.push(grpo.step(prompts).reward);
  const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  expect(mean(rewards.slice(0, 4))).toBeLessThan(0.4); // chance is 1 in 10
  expect(mean(rewards.slice(-5))).toBeGreaterThan(0.7);
  // the reference model stayed put
  const ref = grpo.ref.params[0]!.t.data,
    init = new GPT(model.cfg, 2).params[0]!.t.data;
  expect(Array.from(ref.slice(0, 20))).toEqual(Array.from(init.slice(0, 20)));
  expect(() => grpo.step([Int32Array.from({ length: 7 }, () => 1)])).toThrow(/exceed ctx/);
});
