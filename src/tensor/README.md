# tensor
N-d arrays + reverse-mode autograd. `Backend.matmul` is the single swappable kernel (CPU now; WebGPU/native later via `setBackend`).
Ops: add, mul, scale, sub, sum, mean, reshape, transpose, matmul, softmax, gelu, layerNorm, embedding, crossEntropy. Broadcast is suffix-only.
`gradcheck` in the tests validates every op against numerical gradients.
