import type { Tensor } from "./tensor.ts";

/** A device allocation (a CUDA pointer). */
export interface Dev { p: bigint; bytes: number }

/** One AdamW step's scalars; `k` is the clip factor, `c1`/`c2` the bias corrections. */
export interface AdamStep { lr: number; b1: number; b2: number; eps: number; wd: number; k: number; c1: number; c2: number }
/** Moments kept on the device for a fixed list of parameter sizes. */
export interface AdamState { step(params: Tensor[], o: AdamStep): void }

/** Ops that run on tensors living on the device: only the weights go up and the grads come back, activations never leave. */
export interface DeviceOps {
  /** Upload `params` for one forward/backward. `end` copies their grads back into `.grad` and frees everything made since. */
  begin(params: Tensor[]): void;
  end(): void;
  /** AdamW on the device: grads and weights go up, the weights come back, the moments stay (freed when the state is collected). */
  adam(sizes: number[]): AdamState;
  /** Backward is done with `t`: give its activation grad back to the pool so the next ones reuse it (parameter grads stay for `end`). */
  spent(t: Tensor): void;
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
  gelu(a: Tensor): Tensor;
  layerNorm(x: Tensor, gamma: Tensor, beta: Tensor, eps: number): Tensor;
  embedding(table: Tensor, ids: Int32Array): Tensor;
  crossEntropy(logits: Tensor, targets: Int32Array): Tensor;
}

/** The only hot kernel. Swap this (WebGPU, native FFI) without touching ops or models. */
export interface Backend {
  readonly id: string;
  /** Present when tensors can live on the device (see `DeviceOps`). */
  readonly dev?: DeviceOps;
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
