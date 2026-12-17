export class Tensor {
  grad: Float32Array | null = null;
  backFn: (() => void) | null = null;
  constructor(
    public data: Float32Array,
    public shape: number[],
    public requiresGrad = false,
    public parents: Tensor[] = [],
  ) {
    if (shape.reduce((a, b) => a * b, 1) !== data.length) throw new Error(`shape ${shape} != size ${data.length}`);
  }
  get size() { return this.data.length; }
  ensureGrad() { return (this.grad ??= new Float32Array(this.data.length)); }
  zeroGrad() { this.grad = null; }

  /** Reverse-mode autograd from a scalar. */
  backward(seed?: Float32Array) {
    if (!seed && this.size !== 1) throw new Error("backward() needs a scalar (or a seed gradient)");
    const order: Tensor[] = [], seen = new Set<Tensor>();
    const visit = (t: Tensor) => {
      if (seen.has(t)) return;
      seen.add(t);
      t.parents.forEach(visit);
      order.push(t);
    };
    visit(this);
    if (seed) this.ensureGrad().set(seed); else this.ensureGrad()[0] = 1;
    for (let i = order.length - 1; i >= 0; i--) order[i]!.backFn?.();
  }
}

export const tensor = (data: ArrayLike<number>, shape: number[], requiresGrad = false) =>
  new Tensor(Float32Array.from(data), shape, requiresGrad);
export const zeros = (shape: number[], requiresGrad = false) =>
  new Tensor(new Float32Array(shape.reduce((a, b) => a * b, 1)), shape, requiresGrad);

/** Build an op result; `back` receives the output grad and accumulates into parents. */
export const op = (data: Float32Array, shape: number[], parents: Tensor[], back: (g: Float32Array) => void) => {
  const rg = parents.some((p) => p.requiresGrad);
  const out = new Tensor(data, shape, rg, rg ? parents : []);
  if (rg) out.backFn = () => back(out.grad!);
  return out;
};
