export { Tensor, tensor, zeros } from "./tensor.ts";
export * from "./ops.ts";
export { backend, setBackend, cpu, type Backend } from "./backend.ts";
export { blocked, backends, registerBackend, useBackend } from "./backends.ts";
export { rng, randn } from "./rng.ts";
