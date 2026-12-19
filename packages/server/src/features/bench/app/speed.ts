import { GPT } from "../../model/index.ts";
import { backend, setBackend, useBackend } from "../../tensor/index.ts";
import { AdamW, applyGrads, computeGrads } from "../../training/index.ts";

export interface Shape {
  dim: number;
  layers: number;
  ctx: number;
  batch: number;
  vocab?: number;
  lowMem?: boolean;
  checkpointing?: boolean;
}

/** Floating point work of one training step: weights (6 per parameter per token), attention scores and the output layer. */
export const stepFlops = ({ dim: d, layers: L, ctx, batch, vocab = 4096 }: Shape) => batch * ctx * (72 * L * d * d + 12 * L * ctx * d + 6 * vocab * d);
/** Recomputing activations costs extra forward passes: a third more for checkpointed blocks, about half more in low-memory mode (blocks, heads and loss slices). */
const overhead = (s: Shape) => (s.lowMem ? 1.5 : s.checkpointing ? 1.33 : 1);

const measured = new Map<string, number>(); // backend -> achieved GFLOPS on a probe model

/** Run a few real steps of a small model on `id` and keep the throughput. GPUs get a bigger probe so launch overhead does not dominate. */
const calibrate = (id: string) => {
  const gpu = id.startsWith("cuda"),
    probe: Shape = gpu ? { dim: 320, layers: 4, ctx: 256, batch: 16 } : id.startsWith("native") ? { dim: 128, layers: 2, ctx: 64, batch: 4 } : { dim: 64, layers: 2, ctx: 64, batch: 2 };
  const prev = backend();
  try {
    useBackend(id);
    const m = new GPT({ vocab: 4096, ctx: probe.ctx, dim: probe.dim, heads: 4, layers: probe.layers }),
      opt = new AdamW({ lr: 1e-3 });
    const T = probe.ctx,
      x = Int32Array.from({ length: probe.batch * T }, (_, i) => (i * 7) % 4096),
      b = { x, y: x.map((v) => (v + 1) % 4096), B: probe.batch, T };
    const step = () => applyGrads(m, opt, computeGrads(m, b).grads);
    step(); // warm up (kernel compilation, buffers)
    const t = performance.now();
    step();
    step();
    const gflops = (2 * stepFlops({ ...probe, vocab: 4096 })) / ((performance.now() - t) / 1000) / 1e9;
    measured.set(id, gflops);
    return gflops;
  } finally {
    setBackend(prev);
  }
};

/** Estimated seconds per step for this shape on this backend. The first call per backend runs the probe (a few seconds). The GPU probe is close to the toy preset: a small one leaves the card idle and reads several times too slow. */
export const estimateStep = (id: string, s: Shape) => {
  const g = measured.get(id) ?? calibrate(id);
  return { gflops: g, stepSeconds: (stepFlops(s) * overhead(s)) / (g * 1e9) };
};
