import { dlopen, ptr } from "bun:ffi";
import type { Backend } from "../domain/backend.ts";
import { FP8_NAMES, FP8_PTX } from "./cuda-fp8.ts";
import { MATMUL_PTX } from "./cuda-matmul.ts";
import { KERNELS, KERNEL_NAMES, makeOps } from "./cuda-ops.ts";

/**
 * NVIDIA GPU matmul through the CUDA *driver* API (nvcuda.dll / libcuda.so.1), which ships with the graphics driver: no CUDA toolkit, no nvcc, no native build.
 * The kernel is PTX text that the driver compiles for whatever GPU is installed. `Backend.matmul` is synchronous and so is `cuMemcpyDtoH`, so the usual
 * "WebGPU readback is async" problem does not exist here: every call uploads its operands, launches, and copies the result back.
 */
const PTX =
  `
.version 7.0
.target sm_70
.address_size 64
` + MATMUL_PTX;

const lib = () =>
  dlopen(process.platform === "win32" ? "nvcuda.dll" : "libcuda.so.1", {
    cuInit: { args: ["u32"], returns: "i32" },
    cuDeviceGetCount: { args: ["ptr"], returns: "i32" },
    cuDeviceGet: { args: ["ptr", "i32"], returns: "i32" },
    cuDeviceGetAttribute: { args: ["ptr", "i32", "i32"], returns: "i32" },
    cuDeviceGetName: { args: ["ptr", "i32", "i32"], returns: "i32" },
    cuCtxCreate_v2: { args: ["ptr", "u32", "i32"], returns: "i32" },
    cuModuleLoadData: { args: ["ptr", "ptr"], returns: "i32" },
    cuModuleGetFunction: { args: ["ptr", "u64", "ptr"], returns: "i32" },
    cuMemGetInfo_v2: { args: ["ptr", "ptr"], returns: "i32" },
    cuMemAlloc_v2: { args: ["ptr", "u64"], returns: "i32" },
    cuMemFree_v2: { args: ["u64"], returns: "i32" },
    cuMemsetD32_v2: { args: ["u64", "u32", "u64"], returns: "i32" },
    cuMemcpyHtoD_v2: { args: ["u64", "ptr", "u64"], returns: "i32" },
    cuMemcpyDtoH_v2: { args: ["ptr", "u64", "u64"], returns: "i32" },
    cuLaunchKernel: { args: ["u64", "u32", "u32", "u32", "u32", "u32", "u32", "u32", "ptr", "ptr", "ptr"], returns: "i32" },
  }).symbols;

const ck = (r: number, what: string) => {
  if (r !== 0) throw new Error(`CUDA ${what} failed (error ${r})`);
};
const cstr = (s: string) => new TextEncoder().encode(s + "\0");

/** Is there a CUDA driver and at least one device? Cheap: loads the driver and counts devices, creates no context. */
export const cudaAvailable = () => {
  try {
    const c = lib(),
      n = new Int32Array(1);
    return c.cuInit(0) === 0 && c.cuDeviceGetCount(n) === 0 && n[0]! > 0;
  } catch {
    return false;
  }
};

/** Does device 0 have FP8 tensor cores (compute capability 8.9 or newer: Ada, Hopper, Blackwell)? */
export const cudaFp8Available = () => {
  try {
    const c = lib(),
      dev = new Int32Array(1),
      v = new Int32Array(1);
    if (c.cuInit(0) !== 0 || c.cuDeviceGet(dev, 0) !== 0) return false;
    c.cuDeviceGetAttribute(v, 75, dev[0]!);
    const major = v[0]!;
    c.cuDeviceGetAttribute(v, 76, dev[0]!);
    return major * 10 + v[0]! >= 89;
  } catch {
    return false;
  }
};

/** The name of device 0, for the studio. */
export const cudaName = () => {
  const c = lib(),
    dev = new Int32Array(1),
    name = new Uint8Array(128);
  c.cuInit(0);
  c.cuDeviceGet(dev, 0);
  c.cuDeviceGetName(name, 128, dev[0]!);
  return new TextDecoder().decode(name).split("\0")[0]!;
};

const slot = () => ({ p: 0n, bytes: 0 });

/** One context and module per process; created on first use, so it belongs to the thread that first calls in (a worker process, normally). */
let S: { c: ReturnType<typeof lib>; fns: Record<string, bigint> } | undefined;
const session = () => {
  if (S) return S;
  const c = lib(),
    dev = new Int32Array(1),
    ctx = new BigUint64Array(1),
    mod = new BigUint64Array(1),
    cell = new BigUint64Array(1);
  ck(c.cuInit(0), "init");
  ck(c.cuDeviceGet(dev, 0), "device");
  ck(c.cuCtxCreate_v2(ctx, 0, dev[0]!), "context");
  ck(c.cuModuleLoadData(mod, cstr(PTX + KERNELS)), "kernel load");
  const fns: Record<string, bigint> = {};
  for (const n of ["matmul", "matmulbig", ...KERNEL_NAMES]) {
    ck(c.cuModuleGetFunction(cell, mod[0]!, cstr(n)), `kernel ${n}`);
    fns[n] = cell[0]!;
  }
  if (cudaFp8Available()) {
    // a second module: the FP8 kernels need a newer PTX version and target than the rest
    const m8 = new BigUint64Array(1);
    ck(c.cuModuleLoadData(m8, cstr(FP8_PTX)), "fp8 kernel load");
    for (const n of FP8_NAMES) {
      ck(c.cuModuleGetFunction(cell, m8[0]!, cstr(n)), `kernel ${n}`);
      fns[n] = cell[0]!;
    }
  }
  return (S = { c, fns });
};

export const cuda = (fp8 = false): Backend & { init(): void } => {
  let c: ReturnType<typeof lib>,
    fn = 0n,
    ops: ReturnType<typeof makeOps> | undefined;
  const a = slot(),
    b = slot(),
    o = slot(),
    params = new BigUint64Array(12),
    ints = new Uint32Array(9),
    ptrs = new BigUint64Array(3),
    cell = new BigUint64Array(1);
  params.set([BigInt(ptr(ptrs, 0)), BigInt(ptr(ptrs, 8)), BigInt(ptr(ptrs, 16))]);
  for (let i = 0; i < 9; i++) params[3 + i] = BigInt(ptr(ints, i * 4));
  const init = () => {
    if (fn) return;
    c = session().c;
    fn = session().fns.matmul!;
  };
  /** Device buffers only grow, so a training loop with repeating shapes allocates nothing after the first step. */
  const need = (s: ReturnType<typeof slot>, bytes: number) => {
    if (bytes <= s.bytes) return s.p;
    if (s.p) c.cuMemFree_v2(s.p);
    const size = Math.max(bytes, Math.floor(s.bytes * 1.5));
    ck(c.cuMemAlloc_v2(cell, size), "alloc");
    s.p = cell[0]!;
    s.bytes = size;
    return s.p;
  };
  return {
    id: fp8 ? "cuda-fp8" : "cuda",
    ...(fp8 ? { fp8: true } : {}),
    init,
    get dev() {
      init();
      return (ops ??= makeOps(c, session().fns, ck, fp8));
    },
    matmul(out, x, y, M, K, N, ta, tb, acc) {
      init();
      const pa = need(a, M * K * 4),
        pb = need(b, K * N * 4),
        po = need(o, M * N * 4);
      ck(c.cuMemcpyHtoD_v2(pa, x, M * K * 4), "upload");
      ck(c.cuMemcpyHtoD_v2(pb, y, K * N * 4), "upload");
      if (acc) ck(c.cuMemcpyHtoD_v2(po, out, M * N * 4), "upload");
      ptrs.set([po, pa, pb]);
      ints.set([M, K, N, +ta, +tb, +acc]);
      ck(c.cuLaunchKernel(fn, Math.ceil(N / 16), Math.ceil(M / 16), 1, 16, 16, 1, 0, null, params, null), "launch");
      ck(c.cuMemcpyDtoH_v2(out, po, M * N * 4), "download"); // blocks until the kernel is done
    },
  };
};
