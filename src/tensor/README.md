# tensor
N-d arrays + reverse-mode autograd. `Backend.matmul` is the single swappable kernel (CPU now; WebGPU/native later via `setBackend`).
Ops: add, mul, scale, sub, sum, mean, reshape, transpose, matmul, softmax, gelu, layerNorm, embedding, crossEntropy. Broadcast is suffix-only.
`gradcheck` in the tests validates every op against numerical gradients.

**Backends (PR 23):** `registerBackend` / `useBackend(id)` / `backends()`. Built in: `cpu` (reference) and `blocked` (row-major operands, k unrolled 4x, ~1.9x on the dev box). `job.backend` makes every worker switch before training; the studio picks it per job and benchmarks all backends side by side.
**WebGPU:** `Backend.matmul` is synchronous and WebGPU readback is not, so WebGPU cannot be a drop-in here. The studio's *WebGPU matmul in this browser* button runs a WGSL kernel in the page, checks it against a JS reference and reports GFLOPS (about 20 vs 1.3 for the Bun CPU kernels on the dev machine's integrated GPU). Training on it needs an async/graph-level backend (record the whole forward/backward as GPU command buffers); that is the next step, not done.
