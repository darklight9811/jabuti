import { cpu, setBackend, type Backend } from "../domain/backend.ts";
import { cuda, cudaAvailable, cudaFp8Available } from "./cuda.ts";
import { native, nativeAvailable } from "./native.ts";

const transpose = (x: Float32Array, rows: number, cols: number) => {
  // x is rows x cols -> cols x rows
  const t = new Float32Array(x.length);
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) t[j * rows + i] = x[i * cols + j]!;
  return t;
};

/** Same maths as `cpu`, but operands are brought to plain row-major first and k is unrolled 4x, so each pass over an output row loads and stores it a quarter as often. */
export const blocked: Backend = {
  id: "blocked",
  matmul(out, a, b, M, K, N, ta, tb, acc) {
    const A = ta ? transpose(a, K, M) : a,
      B = tb ? transpose(b, N, K) : b;
    if (!acc) out.fill(0);
    const K4 = K - (K % 4);
    for (let i = 0; i < M; i++) {
      const o = i * N,
        r = i * K;
      let k = 0;
      for (; k < K4; k += 4) {
        const a0 = A[r + k]!,
          a1 = A[r + k + 1]!,
          a2 = A[r + k + 2]!,
          a3 = A[r + k + 3]!,
          b0 = k * N,
          b1 = b0 + N,
          b2 = b1 + N,
          b3 = b2 + N;
        for (let j = 0; j < N; j++) out[o + j]! += a0 * B[b0 + j]! + a1 * B[b1 + j]! + a2 * B[b2 + j]! + a3 * B[b3 + j]!;
      }
      for (; k < K; k++) {
        const av = A[r + k]!,
          bo = k * N;
        for (let j = 0; j < N; j++) out[o + j]! += av * B[bo + j]!;
      }
    }
  },
};

/** Everything a job can ask for by name. Add yours (native FFI, threads...) with `registerBackend`. WebGPU cannot sit here: `matmul` is synchronous, WebGPU readback is not (see the studio's in-browser WebGPU benchmark). */
const registry = new Map<string, Backend>([
  [cpu.id, cpu],
  [blocked.id, blocked],
]);
export const registerBackend = (b: Backend) => void registry.set(b.id, b);
/** Add the NVIDIA GPU backend when a CUDA driver and device are present. Done by the server, not on import, so a machine without one (and the tests) see only the CPU backends. */
/** Also `cuda-fp8` on a GPU with FP8 tensor cores (compute capability 8.9+). */
export const registerCuda = () => {
  if (!registry.has("cuda") && cudaAvailable()) {
    registerBackend(cuda());
    if (cudaFp8Available()) registerBackend(cuda(true));
  }
  return registry.has("cuda");
};
/** Add the Rust CPU backend when `native/` has been built (`bun run build:native`). */
/** Also adds `native-fp8`: the same kernels with weight matmuls in FP8 (E4M3 operands, E5M2 gradients, per-tile scales, f32 accumulate and master weights). */
export const registerNative = () => {
  if (!registry.has("native") && nativeAvailable()) {
    const n = native();
    registerBackend(n);
    registerBackend({ ...n, id: "native-fp8", fp8: true });
  }
  return registry.has("native");
};
export const backends = () => [...registry.values()];
export const useBackend = (id: string) => {
  if (id === "cuda" || id === "cuda-fp8") registerCuda(); // a worker process starts empty: find the GPU on demand
  if (id === "native" || id === "native-fp8") registerNative();
  const b = registry.get(id);
  if (!b) throw new Error(`unknown backend ${id} (have: ${[...registry.keys()].join(", ")})`);
  setBackend(b);
  return b;
};
