import { backend } from "../domain/backend.ts";
import { op, type Tensor } from "../domain/tensor.ts";

/** Softmax of each row of `logits` [N, V] and the log-probability of each row's target. Rust kernel on the native backend, plain loop otherwise. */
const logp = (logits: Float32Array, targets: Int32Array, V: number) => {
  const N = targets.length,
    p = new Float32Array(logits.length),
    lp = new Float32Array(N),
    k = backend().kernels;
  if (k) {
    k.logp(p, lp, logits, targets, V);
    return { p, lp };
  }
  for (let n = 0; n < N; n++) {
    const r = n * V;
    let m = -Infinity,
      s = 0;
    for (let j = 0; j < V; j++) m = Math.max(m, logits[r + j]!);
    for (let j = 0; j < V; j++) s += p[r + j] = Math.exp(logits[r + j]! - m);
    for (let j = 0; j < V; j++) p[r + j]! /= s;
    lp[n] = logits[r + targets[n]!]! - m - Math.log(s);
  }
  return { p, lp };
};

/** Log-probability of each target token under `logits` (no gradient): what the old policy and the reference model are asked for. */
export const tokenLogprobs = (logits: Tensor, targets: Int32Array) => logp(logits.data, targets, logits.shape[1]!).lp;

/** Per-token inputs of the policy loss: log-prob under the policy that sampled the data and under the frozen reference, the advantage of the sequence the token belongs to, and the token's weight in the loss (0 = not part of the loss). */
export interface PolicyTokens {
  old: Float32Array;
  ref: Float32Array;
  adv: Float32Array;
  w: Float32Array;
}

/** GRPO / PPO-clip policy loss over the tokens of sampled completions, with a KL penalty to the reference and no value network:
 *  `sum_t w_t * ( -min(rho*A, clip(rho, 1-eps, 1+eps)*A) + beta * (exp(ref - lp) - (ref - lp) - 1) )`, `rho = exp(lp - old)`.
 *  Returns the scalar loss (differentiable in `logits`) with the mean KL and the share of tokens whose update the clip cut off. */
export const policyLoss = (logits: Tensor, targets: Int32Array, t: PolicyTokens, eps = 0.2, beta = 0.04) => {
  const V = logits.shape[1]!,
    N = targets.length,
    { p, lp } = logp(logits.data, targets, V),
    coef = new Float32Array(N),
    nk = backend().kernels;
  let loss = 0,
    kl = 0,
    wsum = 0,
    clipped = 0,
    live = 0;
  for (let n = 0; n < N; n++) {
    const w = t.w[n]!;
    if (w === 0) continue;
    const rho = Math.exp(lp[n]! - t.old[n]!),
      A = t.adv[n]!,
      d = t.ref[n]! - lp[n]!,
      k3 = Math.exp(d) - d - 1;
    const active = A >= 0 ? rho <= 1 + eps : rho >= 1 - eps; // the min picks the unclipped term exactly here; elsewhere the clip makes it constant
    loss += w * (-Math.min(rho * A, Math.max(1 - eps, Math.min(1 + eps, rho)) * A) + beta * k3);
    coef[n] = -w * ((active ? -A * rho : 0) + beta * (1 - Math.exp(d))); // d loss / d logits[n] = coef[n] * (p - onehot)
    kl += w * k3;
    wsum += w;
    live++;
    if (!active) clipped++;
  }
  const out = op(Float32Array.of(loss), [1], [logits], (g) => {
    const gl = logits.ensureGrad(),
      c = g[0]! === 1 ? coef : coef.map((x) => x * g[0]!);
    if (nk) return nk.xentBackW(gl, p, targets, c, V);
    for (let n = 0; n < N; n++)
      if (c[n]) {
        for (let j = 0; j < V; j++) gl[n * V + j]! += c[n]! * p[n * V + j]!;
        gl[n * V + targets[n]!]! -= c[n]!;
      }
  });
  return { loss: out, kl: wsum ? kl / wsum : 0, clipFrac: live ? clipped / live : 0 };
};
