import { vec } from "../../native/vec.ts";
import { getWeights, type GPT, setWeights } from "../../model/index.ts";
import { crossEntropy } from "../../tensor/index.ts";
import { AdamW, applyGrads, computeGrads, type Batch } from "../../training/index.ts";

/** One member of a swarm: its own weights, its own optimizer, its own data. No coordinator anywhere. */
export class GossipPeer {
  readonly opt: AdamW;
  loss = NaN;
  alive = true;
  /** who this peer last averaged with */
  partner = "";
  constructor(
    readonly id: string,
    readonly group: string,
    readonly model: GPT,
    private data: { next(): Batch },
    readonly lr: number,
  ) {
    this.opt = new AdamW({ lr });
  }

  weights = () => getWeights(this.model, true);
  adopt = (w: Float32Array) => setWeights(this.model, w, true);

  train(localSteps = 1) {
    for (let i = 0; i < localSteps; i++) {
      const r = computeGrads(this.model, this.data.next());
      applyGrads(this.model, this.opt, r.grads, this.lr);
      this.loss = r.loss;
    }
    return this.loss;
  }

  /** Pairwise gossip: both sides end on the midpoint, so the swarm's mean weight vector never changes, only the spread shrinks. Optimizer state stays local. */
  mix(theirs: Float32Array) {
    const w = this.weights();
    if (theirs.length !== w.length) throw new Error("weight size mismatch");
    const r = vec();
    if (r) {
      r.scale(w, 0.5);
      r.axpy(w, theirs, 0.5);
    } else for (let i = 0; i < w.length; i++) w[i] = (w[i]! + theirs[i]!) / 2;
    this.adopt(w);
    return w;
  }
}

/** Forward-only loss of a model on a batch. */
export const lossOn = (model: GPT, b: Batch) => crossEntropy(model.forward(b.x, b.B, b.T), b.y).data[0]!;
