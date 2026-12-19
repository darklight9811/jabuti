import { generate, generateCached } from "../../inference/index.ts";
import { type GPT, getGrads, getWeights, GPT as Model, setWeights } from "../../model/index.ts";
import { add, policyLoss, scale, tokenLogprobs } from "../../tensor/index.ts";
import { AdamW } from "../helpers/optimizer.ts";
import { applyGrads } from "./step.ts";

/** Scores one completion of a prompt (higher is better): a checker, a unit test, a verifier. No learned reward model is needed. */
export type Reward = (prompt: Int32Array, completion: Int32Array) => number;

export interface GrpoConfig {
  /** completions sampled per prompt; the group is each completion's baseline */
  group?: number;
  /** tokens per completion (fixed: this model has no end-of-sequence token) */
  maxNew?: number;
  temperature?: number;
  /** PPO clip range for the probability ratio */
  clip?: number;
  /** weight of the KL penalty to the reference policy (the model as it was when training started) */
  beta?: number;
  lr?: number;
  /** gradient steps on each sampled batch; above 1 the ratio moves off 1 and the clip starts to matter */
  epochs?: number;
  seed?: number;
}

/** Group Relative Policy Optimization: sample a group of completions per prompt, score them, and push up the ones that beat their group's mean (and down the ones below it),
 *  with a PPO-style clip and a KL leash to the starting model. The group replaces the critic: advantage = (reward - group mean) / group std. */
export class Grpo {
  readonly ref: GPT;
  readonly opt: AdamW;
  private round = 0;
  constructor(
    readonly model: GPT,
    readonly reward: Reward,
    readonly cfg: GrpoConfig = {},
  ) {
    this.ref = new Model(model.cfg, 1, false);
    setWeights(this.ref, getWeights(model));
    this.opt = new AdamW({ lr: cfg.lr ?? 1e-3 });
  }

  /** One round on `prompts`: sample, score, update. Returns the mean reward of the samples (before the update) and the loss statistics of the last epoch. */
  step(prompts: Int32Array[]) {
    const { group: G = 8, maxNew = 4, temperature = 1, clip = 0.2, beta = 0.04, epochs = 1, seed = 1, lr = 1e-3 } = this.cfg,
      { model } = this,
      { ctx } = model.cfg;
    const sample = model.cfg.mla ? generateCached : generate,
      round = this.round++;
    const seqs: Int32Array[] = [],
      rewards: number[] = [],
      advs: number[] = [],
      starts: number[] = [];
    prompts.forEach((prompt, i) => {
      if (prompt.length + maxNew > ctx) throw new Error(`prompt ${i}: ${prompt.length} + ${maxNew} tokens exceed ctx ${ctx}`);
      const comps = Array.from({ length: G }, (_, g) => sample(model, prompt, { n: maxNew, temperature, seed: seed + round * 7919 + i * 131 + g })),
        r = comps.map((c) => this.reward(prompt, c));
      const mean = r.reduce((a, b) => a + b, 0) / G,
        std = Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / G);
      comps.forEach((c, g) => {
        seqs.push(Int32Array.from([...prompt, ...c]));
        rewards.push(r[g]!);
        advs.push(std > 0 ? (r[g]! - mean) / (std + 1e-4) : 0);
        starts.push(prompt.length - 1);
      });
    });
    const B = seqs.length,
      T = Math.max(...seqs.map((s) => s.length)) - 1,
      x = new Int32Array(B * T),
      y = new Int32Array(B * T);
    const tok = { old: new Float32Array(B * T), ref: new Float32Array(B * T), adv: new Float32Array(B * T), w: new Float32Array(B * T) };
    seqs.forEach((s, b) => {
      x.set(s.subarray(0, s.length - 1), b * T);
      y.set(s.subarray(1), b * T); // right-padded: padding comes after every real token, so it cannot reach them
      for (let t = starts[b]!; t < s.length - 1; t++) {
        tok.adv[b * T + t] = advs[b]!;
        tok.w[b * T + t] = 1 / (maxNew * B);
      }
    });
    tok.old.set(tokenLogprobs(model.forward(x, B, T), y)); // the policy that sampled the batch
    tok.ref.set(tokenLogprobs(this.ref.forward(x, B, T), y));
    let stats = { loss: 0, kl: 0, clipFrac: 0 };
    for (let e = 0; e < epochs; e++) {
      model.params.forEach((p) => p.t.zeroGrad());
      const { loss, kl, clipFrac } = policyLoss(model.forward(x, B, T), y, tok, clip, beta);
      const total = model.aux ? add(loss, scale(model.aux, model.cfg.moe!.aux ?? 0.01)) : loss;
      total.backward();
      applyGrads(model, this.opt, getGrads(model), lr);
      stats = { loss: loss.data[0]!, kl, clipFrac };
    }
    return { reward: rewards.reduce((a, b) => a + b, 0) / B, ...stats };
  }
}
