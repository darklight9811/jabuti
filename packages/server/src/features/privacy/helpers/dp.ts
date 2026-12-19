import { vec } from "../../native/vec.ts";

/** Scale x down so its L2 norm is at most `c` (returns the factor applied). */
export const clipL2 = (x: Float32Array, c: number) => {
  const r = vec();
  let s = 0;
  if (r) s = r.sumsq(x);
  else for (const v of x) s += v * v;
  const n = Math.sqrt(s),
    f = n > c ? c / n : 1;
  if (f < 1) {
    if (r) r.scale(x, f);
    else for (let i = 0; i < x.length; i++) x[i]! *= f;
  }
  return f;
};

/** Standard normals from the OS CSPRNG (DP noise must not come from a predictable generator). */
export const gaussians = (n: number) => {
  const r = vec();
  if (r) return r.gaussians(n);
  const u = new Uint32Array(n + (n % 2)),
    out = new Float32Array(n);
  for (let o = 0; o < u.length; o += 16384) crypto.getRandomValues(u.subarray(o, Math.min(u.length, o + 16384)));
  for (let i = 0; i < n; i += 2) {
    const a = (u[i]! + 1) / 4294967297,
      b = u[i + 1]! / 4294967296,
      r = Math.sqrt(-2 * Math.log(a));
    out[i] = r * Math.cos(2 * Math.PI * b);
    if (i + 1 < n) out[i + 1] = r * Math.sin(2 * Math.PI * b);
  }
  return out;
};

export const addNoise = (x: Float32Array, sigma: number) => {
  const g = gaussians(x.length),
    r = vec();
  if (r) r.axpy(x, g, sigma);
  else for (let i = 0; i < x.length; i++) x[i]! += sigma * g[i]!;
};

const ALPHAS = [1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 48, 64, 128, 256, 512];

/** (epsilon, delta)-DP of composing Gaussian-mechanism rounds with noise multipliers `zs` (noise std / sensitivity), via Renyi DP (Mironov 2017): rho(a) = a / (2 z^2) per round, eps = min_a sum rho + ln(1/delta)/(a-1).
 *  Every round counts as touching all data once (no subsampling amplification is claimed), sensitivity = one participant's clipped update. */
export const epsilon = (zs: number[], delta = 1e-5) => {
  if (!zs.length) return 0;
  const inv = zs.reduce((s, z) => s + 1 / (2 * z * z), 0);
  return Number.isFinite(inv) ? Math.min(...ALPHAS.map((a) => a * inv + Math.log(1 / delta) / (a - 1))) : Infinity;
};

/** Running budget: add each round's effective noise multiplier, read epsilon any time. */
export class Accountant {
  readonly zs: number[] = [];
  constructor(readonly delta = 1e-5) {}
  add(z: number) {
    this.zs.push(z);
  }
  get rounds() {
    return this.zs.length;
  }
  get epsilon() {
    return epsilon(this.zs, this.delta);
  }
}
