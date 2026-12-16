/** The only hot kernel. Swap this (WebGPU, native FFI) without touching ops or models. */
export interface Backend {
  readonly id: string;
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
