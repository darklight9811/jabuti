import { backend, type Tensor } from "../../tensor/index.ts";
import type { AdamState, DeviceOps } from "../../tensor/domain/backend.ts";

export interface AdamWOpts {
  lr: number;
  beta1?: number;
  beta2?: number;
  eps?: number;
  weightDecay?: number;
  clip?: number;
}

export class AdamW {
  private m: Float32Array[] = [];
  private v: Float32Array[] = [];
  private t = 0;
  private gpu?: AdamState;
  /** `dev`: run on this device (the coordinator has no backend of its own); default is the current backend's, if it has one. */
  constructor(
    public opts: AdamWOpts,
    private dev?: DeviceOps,
  ) {}

  /** Uses each tensor's .grad. `lr` overrides opts.lr (for schedules). */
  step(params: Tensor[], lr = this.opts.lr) {
    const { beta1: b1 = 0.9, beta2: b2 = 0.95, eps = 1e-8, weightDecay: wd = 0.01, clip = 1 } = this.opts;
    let norm = 0;
    for (const p of params) if (p.grad) for (let j = 0, g = p.grad; j < g.length; j++) norm += g[j]! * g[j]!;
    norm = Math.sqrt(norm);
    const k = clip > 0 && norm > clip ? clip / norm : 1;
    this.t++;
    const c1 = 1 - b1 ** this.t,
      c2 = 1 - b2 ** this.t;
    const dev = this.dev ?? backend().dev;
    if (dev) {
      (this.gpu ??= dev.adam(params.map((p) => p.size))).step(params, { lr, b1, b2, eps, wd, k, c1, c2 });
      return norm;
    }
    const nat = backend().kernels;
    params.forEach((p, i) => {
      const g = p.grad;
      if (!g) return;
      if (nat) return nat.adamw(p.data, g, (this.m[i] ??= new Float32Array(p.size)), (this.v[i] ??= new Float32Array(p.size)), { lr, b1, b2, eps, wd: p.shape.length >= 2 ? wd : 0, k, c1, c2 });
      const m = (this.m[i] ??= new Float32Array(p.size)),
        v = (this.v[i] ??= new Float32Array(p.size));
      const decay = p.shape.length >= 2 ? wd : 0;
      for (let j = 0; j < g.length; j++) {
        const gj = g[j]! * k;
        m[j] = b1 * m[j]! + (1 - b1) * gj;
        v[j] = b2 * v[j]! + (1 - b2) * gj * gj;
        p.data[j]! -= lr * (m[j]! / c1 / (Math.sqrt(v[j]! / c2) + eps) + decay * p.data[j]!);
      }
    });
    return norm;
  }
}

/** Outer optimizer for local-step training: SGD with Nesterov momentum on averaged weight deltas (DiLoCo). lr 1, momentum 0 = plain averaging of workers' weights. */
export class NesterovSGD {
  private v: Float32Array[] = [];
  constructor(
    public lr: number,
    public momentum: number,
  ) {}
  step(params: Tensor[]) {
    params.forEach((p, i) => {
      const g = p.grad;
      if (!g) return;
      const v = (this.v[i] ??= new Float32Array(p.size));
      for (let j = 0; j < g.length; j++) {
        v[j] = this.momentum * v[j]! + g[j]!;
        p.data[j]! -= this.lr * (g[j]! + this.momentum * v[j]!);
      }
    });
  }
}

/** Linear warmup then cosine decay to 10%. */
export const lrAt = (step: number, total: number, lr: number, warmup = Math.min(100, total / 10)) =>
  step < warmup ? (lr * (step + 1)) / warmup : lr * (0.1 + 0.45 * (1 + Math.cos((Math.PI * (step - warmup)) / Math.max(1, total - warmup))));
