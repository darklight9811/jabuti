import { cpu, add, gelu, layerNorm, softmax, tensor, type Backend } from "../../tensor/index.ts";

const time = (fn: () => void, min = 150) => {
  fn(); // warm up
  let n = 0;
  const s = performance.now();
  while (performance.now() - s < min) {
    fn();
    n++;
  }
  return (performance.now() - s) / n;
};

/** GFLOPS of one backend's matmul at several sizes. */
export const matmulBench = (be: Backend = cpu, sizes = [64, 128, 256]) =>
  sizes.map((n) => {
    const a = new Float32Array(n * n).fill(1),
      b = new Float32Array(n * n).fill(1),
      out = new Float32Array(n * n);
    const ms = time(() => be.matmul(out, a, b, n, n, n, false, false, false));
    return { n, ms, gflops: (2 * n ** 3) / (ms / 1000) / 1e9 };
  });

/** Per-op time (ms, forward only) on a 256x256 tensor. */
export const opBench = () => {
  const x = tensor(
      Array.from({ length: 65536 }, (_, i) => Math.sin(i)),
      [256, 256],
    ),
    g = tensor(new Array(256).fill(1), [256]),
    z = tensor(new Array(256).fill(0), [256]);
  return { add: time(() => add(x, g)), softmax: time(() => softmax(x)), gelu: time(() => gelu(x)), layerNorm: time(() => layerNorm(x, g, z)) };
};
