import { backend } from "../domain/backend.ts";
import { Tensor } from "../domain/tensor.ts";

/** Activation checkpointing: run `fn` now but keep only its output; when backward arrives, run it again with the graph on and backprop through that.
 *  Trades roughly one extra forward of the block for not holding the block's intermediates. `fn` must be deterministic and may close over parameters (their grads accumulate during the replay). */
export const checkpoint = (fn: (x: Tensor) => Tensor, x: Tensor): Tensor => {
  if (x.dev) return backend().dev!.checkpoint(fn, x);
  const y = fn(x),
    out = new Tensor(y.data, y.shape, true, [x]); // y's graph is dropped here
  out.backFn = () => {
    const xi = new Tensor(x.data, x.shape, x.requiresGrad),
      r = fn(xi);
    r.backward(out.grad!);
    if (x.requiresGrad && xi.grad) {
      const g = x.ensureGrad();
      for (let i = 0; i < g.length; i++) g[i]! += xi.grad[i]!;
    }
  };
  return out;
};
