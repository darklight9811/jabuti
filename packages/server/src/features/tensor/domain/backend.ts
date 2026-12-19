import type { Tensor } from "./tensor.ts";

/** A device allocation (a CUDA pointer). */
export interface Dev {
  p: bigint;
  bytes: number;
}

/** One AdamW step's scalars; `k` is the clip factor, `c1`/`c2` the bias corrections. */
export interface AdamStep {
  lr: number;
  b1: number;
  b2: number;
  eps: number;
  wd: number;
  k: number;
  c1: number;
  c2: number;
}
/** Moments kept on the device for a fixed list of parameter sizes. */
export interface AdamState {
  step(params: Tensor[], o: AdamStep): void;
  /** The moments, flattened in parameter order, for pausing a run; `load` puts them back. */
  save(): { m: Float32Array; v: Float32Array };
  load(m: Float32Array, v: Float32Array): void;
}

/** Ops that run on tensors living on the device: only the weights go up and the grads come back, activations never leave. */
export interface DeviceOps {
  /** When set, never allocate unless this many bytes of device memory stay free afterwards; the allocation fails as out of memory instead.
   *  Without it Windows drivers quietly spill into system RAM and a step crawls rather than failing. */
  reserve?: number;
  /** device bytes free on the whole machine; undefined when it cannot be read */
  free?(): number | undefined;
  /** give the buffer pool back to the device, so the next allocations are checked against what is really free now */
  trim?(): void;
  /** Upload `params` for one forward/backward. `end` copies their grads back into `.grad` and frees everything made since. */
  begin(params: Tensor[]): void;
  end(): void;
  /** AdamW on the device: grads and weights go up, the weights come back, the moments stay (freed when the state is collected). */
  adam(sizes: number[]): AdamState;
  /** Backward is done with `t`: give its activation grad back to the pool so the next ones reuse it (parameter grads stay for `end`). */
  spent(t: Tensor): void;
  /** Activation checkpointing on the device: run `fn`, free every buffer it allocated except the output, and in backward replay it on the output's gradient. */
  checkpoint(fn: (x: Tensor) => Tensor, x: Tensor): Tensor;
  download(t: Tensor): Float32Array;
  seed(t: Tensor): void;
  add(a: Tensor, b: Tensor): Tensor;
  mul(a: Tensor, b: Tensor): Tensor;
  scale(a: Tensor, s: number): Tensor;
  sum(a: Tensor): Tensor;
  reshape(a: Tensor, shape: number[]): Tensor;
  transpose(a: Tensor): Tensor;
  matmul(a: Tensor, b: Tensor): Tensor;
  softmax(a: Tensor): Tensor;
  /** Causal attention of one head ([B, T, hs] each) without the [T, T] scores; `span` > 0 looks back that many tokens at most. */
  attention(q: Tensor, k: Tensor, v: Tensor, scale: number, span: number): Tensor;
  gelu(a: Tensor): Tensor;
  layerNorm(x: Tensor, gamma: Tensor, beta: Tensor, eps: number): Tensor;
  embedding(table: Tensor, ids: Int32Array): Tensor;
  crossEntropy(logits: Tensor, targets: Int32Array): Tensor;
}

type F = Float32Array;
/** Native CPU kernels over `Float32Array`s (no copies). `y` arguments accumulate (`y += ...`), `out` ones are overwritten; sizes come from the arrays and `D` is the last dim. */
export interface Kernels {
  matmulBatch(out: F, a: F, b: F, M: number, K: number, N: number, ta: boolean, tb: boolean, acc: boolean, batch: number, sa: number, sb: number, so: number): void;
  add(out: F, a: F, b: F): void;
  mul(out: F, a: F, b: F): void;
  scale(out: F, a: F, s: number): void;
  axpy(y: F, x: F, s: number): void;
  addmod(y: F, x: F): void;
  mulga(y: F, g: F, b: F): void;
  mulgb(y: F, g: F, a: F): void;
  sum(a: F): number;
  transpose(out: F, a: F, batch: number, R: number, C: number, acc: boolean): void;
  softmax(out: F, a: F, D: number): void;
  /** Fused causal attention of one head over `batch` sequences ([batch, T, hs] each): no [T, T] score matrix, `lse` keeps one log-sum-exp per row for backward. Absent where only matmul-level ops exist. */
  attention?(out: F, lse: F, q: F, k: F, v: F, batch: number, T: number, hs: number, scale: number): void;
  /** Accumulates into dq/dk/dv (null = not needed). */
  attentionBack?(dq: F | null, dk: F | null, dv: F | null, g: F, out: F, lse: F, q: F, k: F, v: F, batch: number, T: number, hs: number, scale: number): void;
  softmaxBack(y: F, g: F, o: F, D: number): void;
  gelu(out: F, a: F): void;
  geluBack(y: F, g: F, a: F): void;
  layerNorm(out: F, xh: F, inv: F, x: F, gam: F, be: F, D: number, eps: number): void;
  layerNormBackX(y: F, xh: F, inv: F, g: F, gam: F, D: number): void;
  layerNormBackP(gg: F | null, gb: F | null, xh: F, g: F, D: number): void;
  embedding(out: F, table: F, ids: Int32Array, D: number): void;
  embeddingBack(y: F, ids: Int32Array, g: F, D: number): void;
  xent(p: F, logits: F, targets: Int32Array, V: number): number;
  xentBack(y: F, p: F, targets: Int32Array, s: number, V: number): void;
  adamw(w: F, g: F, m: F, v: F, o: AdamStep): void;
  /** Softmax `p` of each row of `logits` and the log-probability `lp` of each row's target; `y += w[r] * (p[r] - onehot)` row by row. */
  logp(p: F, lp: F, logits: F, targets: Int32Array, V: number): void;
  xentBackW(y: F, p: F, targets: Int32Array, w: F, V: number): void;
  /** FP8 numerics: `out` = `src` ([rows, cols]) rounded to 8-bit floats with one scale per `tr x tc` tile, as dequantized f32. `fmt` 0 = E4M3, 1 = E5M2. */
  fq(out: F, src: F, rows: number, cols: number, tr: number, tc: number, fmt: 0 | 1): void;
  /** Mixture-of-experts routing (see `helpers/moe-ops.ts`). */
  topkGate(logits: F, idx: Int32Array, gates: F, N: number, E: number, k: number): void;
  topkGateBack(gl: F, g: F, gates: F, idx: Int32Array, N: number, E: number, k: number): void;
  gather(out: F, src: F, rows: Int32Array, D: number): void;
  scatterAdd(y: F, g: F, rows: Int32Array, D: number): void;
  combine(out: F, y: F, rows: Int32Array, w: F, D: number): void;
  combineBack(gy: F, gw: F, g: F, y: F, rows: Int32Array, w: F, D: number): void;
}

/** The only hot kernel. Swap this (WebGPU, native FFI) without touching ops or models. */
export interface Backend {
  readonly id: string;
  /** Present when tensors can live on the device (see `DeviceOps`). */
  readonly dev?: DeviceOps;
  /** Present on the native CPU backend: whole ops in Rust, not just `matmul`. */
  readonly kernels?: Kernels;
  /** Weight matmuls run with FP8 operands (needs `kernels.fq`): the mixed-precision recipe, with f32 master weights and f32 accumulation. */
  readonly fp8?: boolean;
  /** out (+)= op(a) · op(b); op(a) is MxK (a stored KxM if ta), op(b) is KxN (b stored NxK if tb). */
  matmul(out: Float32Array, a: Float32Array, b: Float32Array, M: number, K: number, N: number, ta: boolean, tb: boolean, acc: boolean): void;
}

export const cpu: Backend = {
  id: "cpu",
  matmul(out, a, b, M, K, N, ta, tb, acc) {
    if (!acc) out.fill(0);
    for (let i = 0; i < M; i++)
      for (let k = 0; k < K; k++) {
        const av = a[ta ? k * M + i : i * K + k]!;
        if (av === 0) continue;
        const o = i * N;
        if (tb) for (let j = 0; j < N; j++) out[o + j]! += av * b[j * K + k]!;
        else for (let j = 0, bo = k * N; j < N; j++) out[o + j]! += av * b[bo + j]!;
      }
  },
};

let current: Backend = cpu;
export const setBackend = (b: Backend) => void (current = b);
export const backend = () => current;
