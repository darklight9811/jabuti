import { GPT } from "../../model/index.ts";
import { crossEntropy, layerNorm, rng, softmax, tensor } from "../../tensor/index.ts";
import { AdamW, applyGrads, computeGrads, type Batch } from "../../training/index.ts";
import curve from "../fixtures/curve.json";
import { refForward, refLoss, refParams } from "../domain/reference.ts";

export interface Check {
  name: string;
  ok: boolean;
  value: number;
  tol: number;
  note?: string;
}

export const CFG = { vocab: 24, ctx: 8, dim: 16, heads: 2, layers: 2 };
export const batchOf = (seed: number): Batch => {
  const r = rng(seed),
    x = Int32Array.from({ length: 16 }, () => Math.floor(r() * CFG.vocab)),
    y = Int32Array.from({ length: 16 }, () => Math.floor(r() * CFG.vocab));
  return { x, y, B: 2, T: 8 };
};

/** 50 AdamW steps on a fixed deterministic corpus; the committed fixture pins the loss curve. */
export const lossCurve = (steps = 50) => {
  const m = new GPT(CFG, 11),
    opt = new AdamW({ lr: 3e-3 }),
    r = rng(5),
    corpus = Int32Array.from({ length: 400 }, (_, i) => (i * 7 + Math.floor(r() * 3)) % CFG.vocab),
    out: number[] = [];
  for (let s = 0; s < steps; s++) {
    const x = new Int32Array(16),
      y = new Int32Array(16);
    for (let b = 0; b < 2; b++) {
      const o = (s * 13 + b * 101) % (corpus.length - 9);
      x.set(corpus.subarray(o, o + 8), b * 8);
      y.set(corpus.subarray(o + 1, o + 9), b * 8);
    }
    const g = computeGrads(m, { x, y, B: 2, T: 8 });
    applyGrads(m, opt, g.grads, 3e-3);
    out.push(g.loss);
  }
  return out;
};

/** Forward logits, parameter gradients and the loss curve against an independent float64 implementation and finite differences, plus stability on extreme inputs. */
export const runQuality = (): Check[] => {
  const checks: Check[] = [],
    add = (name: string, value: number, tol: number, note?: string) => checks.push({ name, ok: Number.isFinite(value) && value <= tol, value, tol, note });
  const m = new GPT(CFG, 3),
    b = batchOf(1);
  m.params.forEach(({ t }) =>
    t.data.forEach((_, i) => {
      t.data[i] += Math.sin(i * 1.7) * 0.05;
    }),
  ); // move off the init so every path matters
  const P2 = refParams(m),
    ref = refForward(CFG, P2, b.x, b.B, b.T),
    ours = m.forward(b.x, b.B, b.T).data;
  add("forward logits vs float64 reference (max abs diff)", Math.max(...ref.map((v, i) => Math.abs(v - ours[i]!))), 2e-5, "float32 vs float64");
  const g = computeGrads(m, b);
  add("loss vs float64 reference", Math.abs(g.loss - refLoss(ref, b.y, CFG.vocab)), 1e-5);
  // gradients: central differences of the float64 reference loss on a deterministic sample of parameters
  let worst = 0,
    n = 0,
    off = 0;
  const loss = () => refLoss(refForward(CFG, P2, b.x, b.B, b.T), b.y, CFG.vocab);
  for (const { name, t } of m.params) {
    for (let i = 0; i < t.size; i += Math.max(1, Math.floor(t.size / 6))) {
      const arr = P2.get(name)!,
        o = arr[i]!,
        e = 1e-5;
      arr[i] = o + e;
      const hi = loss();
      arr[i] = o - e;
      const lo = loss();
      arr[i] = o;
      const num = (hi - lo) / (2 * e),
        a = g.grads[off + i]!;
      worst = Math.max(worst, Math.abs(num - a) / Math.max(1e-3, Math.abs(num), Math.abs(a)));
      n++;
    }
    off += t.size;
  }
  add(`gradients vs float64 finite differences (${n} sampled params, max relative error)`, worst, 2e-2, "float32 grads");
  const run = lossCurve(),
    fx = curve as number[];
  add("50-step loss curve vs committed fixture (max abs diff)", Math.max(...run.map((v, i) => Math.abs(v - fx[i]!))), 2e-3);
  add("training loss decreases over 50 steps (final / initial)", run[49]! / run[0]!, 0.97);
  // numerical stability
  const big = tensor([1000, 1001, -1000, 0], [2, 2]),
    sm = softmax(big);
  add("softmax with logits of magnitude 1000 stays finite and sums to 1", sm.data.every(Number.isFinite) ? Math.abs(sm.data[0]! + sm.data[1]! - 1) : NaN, 1e-6);
  const lnc = layerNorm(tensor([5, 5, 5, 5], [1, 4]), tensor([1, 1, 1, 1], [4]), tensor([0, 0, 0, 0], [4]));
  add("layerNorm of a constant row is finite (zero variance)", lnc.data.every(Number.isFinite) ? 0 : NaN, 0);
  const ce = crossEntropy(tensor([500, -500, 0, 0], [2, 2], true), Int32Array.of(1, 0));
  add("cross entropy with a confidently wrong logit is finite", ce.data[0]! > 0 && Number.isFinite(ce.data[0]!) ? 0 : NaN, 0);
  return checks;
};
