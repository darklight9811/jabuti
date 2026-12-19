import { backend, type Dev } from "./backend.ts";

const EMPTY = new Float32Array(0);

export class Tensor {
  grad: Float32Array | null = null;
  /** Device copy of `data` / of the grad, while a device backend is mid-step. */
  dev: Dev | null = null;
  gdev: Dev | null = null;
  readonly size: number;
  backFn: (() => void) | null = null;
  constructor(
    public data: Float32Array,
    public shape: number[],
    public requiresGrad = false,
    public parents: Tensor[] = [],
  ) {
    this.size = shape.reduce((a, b) => a * b, 1);
    if (data !== EMPTY && this.size !== data.length) throw new Error(`shape ${shape} != size ${data.length}`);
  }
  ensureGrad() {
    return (this.grad ??= new Float32Array(this.data.length));
  }
  zeroGrad() {
    this.grad = null;
    this.gdev = null;
  }

  /** Reverse-mode autograd from a scalar. */
  backward(seed?: Float32Array) {
    if (!seed && !this.gdev && this.size !== 1) throw new Error("backward() needs a scalar (or a seed gradient)");
    const order: Tensor[] = [],
      seen = new Set<Tensor>();
    const visit = (t: Tensor) => {
      if (seen.has(t)) return;
      seen.add(t);
      t.parents.forEach(visit);
      order.push(t);
    };
    visit(this);
    if (this.dev) {
      if (!this.gdev) backend().dev!.seed(this);
    } // a device checkpoint replay arrives with its gradient already in place
    else if (seed) this.ensureGrad().set(seed);
    else this.ensureGrad()[0] = 1;
    for (let i = order.length - 1; i >= 0; i--) {
      const t = order[i]!;
      t.backFn?.();
      if (t.gdev) backend().dev!.spent(t);
    }
  }
}

export const tensor = (data: ArrayLike<number>, shape: number[], requiresGrad = false) => new Tensor(Float32Array.from(data), shape, requiresGrad);

let recording = true;
/** Run `fn` without recording for backward: its results keep nothing they were computed from alive. */
export const noGrad = <T>(fn: () => T): T => {
  const was = recording;
  recording = false;
  try {
    return fn();
  } finally {
    recording = was;
  }
};

/** Build an op result; `back` receives the output grad and accumulates into parents. */
export const op = (data: Float32Array, shape: number[], parents: Tensor[], back: (g: Float32Array) => void) => {
  const rg = recording && parents.some((p) => p.requiresGrad);
  const out = new Tensor(data, shape, rg, rg ? parents : []);
  if (rg) out.backFn = () => back(out.grad!);
  return out;
};

/** A leaf that views a buffer already on the device (the input of a checkpointed block being replayed). */
export const deviceLeaf = (dev: Dev, shape: number[], requiresGrad: boolean) => {
  const t = new Tensor(EMPTY, shape, requiresGrad);
  t.dev = dev;
  return t;
};

/** Like `op`, for a result that lives on the device. Its `.data` is downloaded the first time someone reads it. */
export const opDev = (dev: Dev, shape: number[], parents: Tensor[], back: (g: Dev) => void) => {
  const rg = recording && parents.some((p) => p.requiresGrad);
  const out = new Tensor(EMPTY, shape, rg, rg ? parents : []);
  out.dev = dev;
  let host: Float32Array | undefined;
  Object.defineProperty(out, "data", {
    get: () => (host ??= backend().dev!.download(out)),
    set: (v: Float32Array) => {
      host = v;
    },
    configurable: true,
  });
  if (rg) out.backFn = () => back(out.gdev!);
  return out;
};
