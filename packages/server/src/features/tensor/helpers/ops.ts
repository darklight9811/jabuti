import { backend } from "../domain/backend.ts";
import { op, Tensor } from "../domain/tensor.ts";

/** Tensors that are mid-step on the device are computed there. */
const onDev = (...t: Tensor[]) => (t.some((x) => x.dev) ? backend().dev : undefined);

const prod = (s: number[]) => s.reduce((a, b) => a * b, 1);

// ponytail: broadcasting is suffix-only (bias [D] onto [..., D], or scalar). General strides if a model needs it.
const checkBroadcast = (a: Tensor, b: Tensor) => {
  if (b.size > a.size || a.size % b.size || !b.shape.every((d, i) => d === a.shape[a.shape.length - b.shape.length + i]))
    throw new Error(`cannot broadcast ${b.shape} onto ${a.shape}`);
};

export const add = (a: Tensor, b: Tensor) => {
  checkBroadcast(a, b);
  const d = onDev(a, b); if (d) return d.add(a, b);
  const n = b.size, out = new Float32Array(a.size);
  for (let i = 0; i < out.length; i++) out[i] = a.data[i]! + b.data[i % n]!;
  return op(out, a.shape, [a, b], (g) => {
    if (a.requiresGrad) { const ga = a.ensureGrad(); for (let i = 0; i < g.length; i++) ga[i]! += g[i]!; }
    if (b.requiresGrad) { const gb = b.ensureGrad(); for (let i = 0; i < g.length; i++) gb[i % n]! += g[i]!; }
  });
};

export const mul = (a: Tensor, b: Tensor) => {
  checkBroadcast(a, b);
  const d = onDev(a, b); if (d) return d.mul(a, b);
  const n = b.size, out = new Float32Array(a.size);
  for (let i = 0; i < out.length; i++) out[i] = a.data[i]! * b.data[i % n]!;
  return op(out, a.shape, [a, b], (g) => {
    if (a.requiresGrad) { const ga = a.ensureGrad(); for (let i = 0; i < g.length; i++) ga[i]! += g[i]! * b.data[i % n]!; }
    if (b.requiresGrad) { const gb = b.ensureGrad(); for (let i = 0; i < g.length; i++) gb[i % n]! += g[i]! * a.data[i]!; }
  });
};

export const scale = (a: Tensor, s: number) => {
  const d = onDev(a); if (d) return d.scale(a, s);
  const out = a.data.map((x) => x * s);
  return op(out, a.shape, [a], (g) => { const ga = a.ensureGrad(); for (let i = 0; i < g.length; i++) ga[i]! += g[i]! * s; });
};

export const sub = (a: Tensor, b: Tensor) => add(a, scale(b, -1));

export const sum = (a: Tensor) => {
  const d = onDev(a); if (d) return d.sum(a);
  let s = 0;
  for (const x of a.data) s += x;
  return op(Float32Array.of(s), [1], [a], (g) => { const ga = a.ensureGrad(); for (let i = 0; i < ga.length; i++) ga[i]! += g[0]!; });
};
export const mean = (a: Tensor) => scale(sum(a), 1 / a.size);

export const reshape = (a: Tensor, shape: number[]) =>
  onDev(a)?.reshape(a, shape) ?? op(a.data, shape, [a], (g) => { const ga = a.ensureGrad(); for (let i = 0; i < g.length; i++) ga[i]! += g[i]!; });

const transposeData = (src: Float32Array, batch: number, R: number, C: number) => {
  const out = new Float32Array(src.length);
  for (let b = 0, o = 0; b < batch; b++, o += R * C)
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) out[o + c * R + r] = src[o + r * C + c]!;
  return out;
};

/** Swap the last two dims. */
export const transpose = (a: Tensor) => {
  const d = onDev(a); if (d) return d.transpose(a);
  const [R, C] = a.shape.slice(-2) as [number, number], batch = a.size / (R * C);
  return op(transposeData(a.data, batch, R, C), [...a.shape.slice(0, -2), C, R], [a], (g) => {
    const ga = a.ensureGrad(), t = transposeData(g, batch, C, R);
    for (let i = 0; i < t.length; i++) ga[i]! += t[i]!;
  });
};

/** a [..., M, K] x b [K, N] (shared weight) or b [..., K, N] (same batch dims). */
export const matmul = (a: Tensor, b: Tensor) => {
  const [M, K] = a.shape.slice(-2) as [number, number], N = b.shape[b.shape.length - 1]!;
  if (b.shape[b.shape.length - 2] !== K) throw new Error(`matmul ${a.shape} x ${b.shape}`);
  const d = onDev(a, b); if (d) return d.matmul(a, b);
  const shared = b.shape.length === 2;
  if (!shared && prod(a.shape.slice(0, -2)) !== prod(b.shape.slice(0, -2))) throw new Error(`matmul batch ${a.shape} x ${b.shape}`);
  const batch = shared ? 1 : a.size / (M * K), Mt = shared ? a.size / K : M; // shared: fold batch into rows
  const out = new Float32Array((shared ? Mt : batch * M) * N), be = backend();
  for (let i = 0; i < batch; i++)
    be.matmul(out.subarray(i * Mt * N, (i + 1) * Mt * N), a.data.subarray(i * Mt * K, (i + 1) * Mt * K), b.data.subarray(i * K * N, (i + 1) * K * N), Mt, K, N, false, false, false);
  return op(out, [...a.shape.slice(0, -1), N], [a, b], (g) => {
    const ga = a.requiresGrad ? a.ensureGrad() : null, gb = b.requiresGrad ? b.ensureGrad() : null;
    for (let i = 0; i < batch; i++) {
      const gi = g.subarray(i * Mt * N, (i + 1) * Mt * N);
      if (ga) be.matmul(ga.subarray(i * Mt * K, (i + 1) * Mt * K), gi, b.data.subarray(i * K * N, (i + 1) * K * N), Mt, N, K, false, true, true);
      if (gb) be.matmul(gb.subarray(i * K * N, (i + 1) * K * N), a.data.subarray(i * Mt * K, (i + 1) * Mt * K), gi, K, Mt, N, true, false, true);
    }
  });
};

/** Softmax over the last dim. */
export const softmax = (a: Tensor) => {
  const d = onDev(a); if (d) return d.softmax(a);
  const D = a.shape[a.shape.length - 1]!, out = new Float32Array(a.size);
  for (let r = 0; r < a.size; r += D) {
    let m = -Infinity;
    for (let j = 0; j < D; j++) m = Math.max(m, a.data[r + j]!);
    let s = 0;
    for (let j = 0; j < D; j++) s += (out[r + j] = Math.exp(a.data[r + j]! - m));
    for (let j = 0; j < D; j++) out[r + j]! /= s;
  }
  return op(out, a.shape, [a], (g) => {
    const ga = a.ensureGrad();
    for (let r = 0; r < out.length; r += D) {
      let dot = 0;
      for (let j = 0; j < D; j++) dot += g[r + j]! * out[r + j]!;
      for (let j = 0; j < D; j++) ga[r + j]! += out[r + j]! * (g[r + j]! - dot);
    }
  });
};

const C = Math.sqrt(2 / Math.PI);
export const gelu = (a: Tensor) => {
  const d = onDev(a); if (d) return d.gelu(a);
  const out = a.data.map((x) => 0.5 * x * (1 + Math.tanh(C * (x + 0.044715 * x ** 3))));
  return op(out, a.shape, [a], (g) => {
    const ga = a.ensureGrad();
    for (let i = 0; i < g.length; i++) {
      const x = a.data[i]!, t = Math.tanh(C * (x + 0.044715 * x ** 3));
      ga[i]! += g[i]! * (0.5 * (1 + t) + 0.5 * x * (1 - t * t) * C * (1 + 3 * 0.044715 * x * x));
    }
  });
};

export const layerNorm = (x: Tensor, gamma: Tensor, beta: Tensor, eps = 1e-5) => {
  const d = onDev(x, gamma, beta); if (d) return d.layerNorm(x, gamma, beta, eps);
  const D = x.shape[x.shape.length - 1]!, out = new Float32Array(x.size), xhat = new Float32Array(x.size), inv = new Float32Array(x.size / D);
  for (let r = 0, row = 0; r < x.size; r += D, row++) {
    let mu = 0, v = 0;
    for (let j = 0; j < D; j++) mu += x.data[r + j]!;
    mu /= D;
    for (let j = 0; j < D; j++) v += (x.data[r + j]! - mu) ** 2;
    inv[row] = 1 / Math.sqrt(v / D + eps);
    for (let j = 0; j < D; j++) out[r + j] = (xhat[r + j] = (x.data[r + j]! - mu) * inv[row]!) * gamma.data[j]! + beta.data[j]!;
  }
  return op(out, x.shape, [x, gamma, beta], (g) => {
    const gx = x.requiresGrad ? x.ensureGrad() : null, gg = gamma.requiresGrad ? gamma.ensureGrad() : null, gb = beta.requiresGrad ? beta.ensureGrad() : null;
    for (let r = 0, row = 0; r < g.length; r += D, row++) {
      let s1 = 0, s2 = 0;
      for (let j = 0; j < D; j++) {
        const dxh = g[r + j]! * gamma.data[j]!;
        s1 += dxh; s2 += dxh * xhat[r + j]!;
        if (gg) gg[j]! += g[r + j]! * xhat[r + j]!;
        if (gb) gb[j]! += g[r + j]!;
      }
      if (gx) for (let j = 0; j < D; j++) gx[r + j]! += (inv[row]! / D) * (D * g[r + j]! * gamma.data[j]! - s1 - xhat[r + j]! * s2);
    }
  });
};

/** Rows of `table` [V, D] picked by ids -> [ids.length, D]. */
export const embedding = (table: Tensor, ids: Int32Array) => {
  const d = onDev(table); if (d) return d.embedding(table, ids);
  const D = table.shape[1]!, out = new Float32Array(ids.length * D);
  ids.forEach((id, i) => out.set(table.data.subarray(id * D, (id + 1) * D), i * D));
  return op(out, [ids.length, D], [table], (g) => {
    const gt = table.ensureGrad();
    ids.forEach((id, i) => { for (let d = 0; d < D; d++) gt[id * D + d]! += g[i * D + d]!; });
  });
};

/** Mean cross-entropy of logits [N, V] against target ids. */
export const crossEntropy = (logits: Tensor, targets: Int32Array) => {
  const d = onDev(logits); if (d) return d.crossEntropy(logits, targets);
  const V = logits.shape[1]!, N = targets.length, p = new Float32Array(logits.size);
  let loss = 0;
  for (let n = 0; n < N; n++) {
    const r = n * V;
    let m = -Infinity;
    for (let j = 0; j < V; j++) m = Math.max(m, logits.data[r + j]!);
    let s = 0;
    for (let j = 0; j < V; j++) s += (p[r + j] = Math.exp(logits.data[r + j]! - m));
    for (let j = 0; j < V; j++) p[r + j]! /= s;
    loss -= logits.data[r + targets[n]!]! - m - Math.log(s); // log-sum-exp form: log(p) would be -inf when p underflows
  }
  return op(Float32Array.of(loss / N), [1], [logits], (g) => {
    const gl = logits.ensureGrad();
    for (let n = 0; n < N; n++)
      for (let j = 0; j < V; j++) gl[n * V + j]! += (g[0]! / N) * (p[n * V + j]! - (j === targets[n] ? 1 : 0));
  });
};

/** Cross entropy against a full target distribution (rows of `probs`), for distillation. */
export const softCrossEntropy = (logits: Tensor, probs: Float32Array) => {
  const V = logits.shape[1]!, N = logits.shape[0]!, p = new Float32Array(logits.size);
  let loss = 0;
  for (let n = 0; n < N; n++) {
    const r = n * V;
    let m = -Infinity;
    for (let j = 0; j < V; j++) m = Math.max(m, logits.data[r + j]!);
    let s = 0;
    for (let j = 0; j < V; j++) s += (p[r + j] = Math.exp(logits.data[r + j]! - m));
    for (let j = 0; j < V; j++) { p[r + j]! /= s; loss -= probs[r + j]! * Math.log(Math.max(p[r + j]!, 1e-30)); }
  }
  return op(Float32Array.of(loss / N), [1], [logits], (g) => {
    const gl = logits.ensureGrad();
    for (let i = 0; i < gl.length; i++) gl[i]! += (g[0]! / N) * (p[i]! - probs[i]!);
  });
};
