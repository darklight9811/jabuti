import { dlopen, ptr } from "bun:ffi";
import type { Backend } from "../domain/backend.ts";

/**
 * NVIDIA GPU matmul through the CUDA *driver* API (nvcuda.dll / libcuda.so.1), which ships with the graphics driver: no CUDA toolkit, no nvcc, no native build.
 * The kernel is PTX text that the driver compiles for whatever GPU is installed. `Backend.matmul` is synchronous and so is `cuMemcpyDtoH`, so the usual
 * "WebGPU readback is async" problem does not exist here: every call uploads its operands, launches, and copies the result back.
 */
const PTX = `
.version 7.0
.target sm_70
.address_size 64

.visible .entry matmul(.param .u64 po, .param .u64 pa, .param .u64 pb, .param .u32 pM, .param .u32 pK, .param .u32 pN, .param .u32 pta, .param .u32 ptb, .param .u32 pacc)
{
  .reg .pred %p<8>;
  .reg .b32 %r<24>;
  .reg .b64 %rd<12>;
  .reg .f32 %f<6>;
  ld.param.u64 %rd1, [po]; ld.param.u64 %rd2, [pa]; ld.param.u64 %rd3, [pb];
  ld.param.u32 %r1, [pM]; ld.param.u32 %r2, [pK]; ld.param.u32 %r3, [pN]; ld.param.u32 %r4, [pta]; ld.param.u32 %r5, [ptb]; ld.param.u32 %r6, [pacc];
  mov.u32 %r7, %ctaid.x; mov.u32 %r8, %ntid.x; mov.u32 %r9, %tid.x; mad.lo.u32 %r10, %r7, %r8, %r9;      // column j
  mov.u32 %r11, %ctaid.y; mov.u32 %r12, %ntid.y; mov.u32 %r13, %tid.y; mad.lo.u32 %r14, %r11, %r12, %r13; // row i
  setp.ge.u32 %p1, %r14, %r1; setp.ge.u32 %p2, %r10, %r3; or.pred %p3, %p1, %p2;
  @%p3 bra DONE;
  setp.ne.u32 %p5, %r4, 0; setp.ne.u32 %p6, %r5, 0;
  mov.f32 %f1, 0f00000000; mov.u32 %r15, 0;
LOOP:
  setp.ge.u32 %p4, %r15, %r2;
  @%p4 bra STORE;
  mad.lo.u32 %r16, %r15, %r1, %r14;  // a stored KxM: k*M+i
  mad.lo.u32 %r17, %r14, %r2, %r15;  // a stored MxK: i*K+k
  selp.u32 %r18, %r16, %r17, %p5;
  mad.lo.u32 %r19, %r10, %r2, %r15;  // b stored NxK: j*K+k
  mad.lo.u32 %r20, %r15, %r3, %r10;  // b stored KxN: k*N+j
  selp.u32 %r21, %r19, %r20, %p6;
  mul.wide.u32 %rd4, %r18, 4; add.u64 %rd5, %rd2, %rd4; ld.global.f32 %f2, [%rd5];
  mul.wide.u32 %rd6, %r21, 4; add.u64 %rd7, %rd3, %rd6; ld.global.f32 %f3, [%rd7];
  fma.rn.f32 %f1, %f2, %f3, %f1;
  add.u32 %r15, %r15, 1;
  bra LOOP;
STORE:
  mad.lo.u32 %r22, %r14, %r3, %r10;
  mul.wide.u32 %rd8, %r22, 4; add.u64 %rd9, %rd1, %rd8;
  setp.ne.u32 %p7, %r6, 0;
  @%p7 ld.global.f32 %f4, [%rd9];
  @%p7 add.f32 %f1, %f1, %f4;
  st.global.f32 [%rd9], %f1;
DONE:
  ret;
}
`;

const lib = () => dlopen(process.platform === "win32" ? "nvcuda.dll" : "libcuda.so.1", {
  cuInit: { args: ["u32"], returns: "i32" },
  cuDeviceGetCount: { args: ["ptr"], returns: "i32" },
  cuDeviceGet: { args: ["ptr", "i32"], returns: "i32" },
  cuDeviceGetName: { args: ["ptr", "i32", "i32"], returns: "i32" },
  cuCtxCreate_v2: { args: ["ptr", "u32", "i32"], returns: "i32" },
  cuModuleLoadData: { args: ["ptr", "ptr"], returns: "i32" },
  cuModuleGetFunction: { args: ["ptr", "u64", "ptr"], returns: "i32" },
  cuMemAlloc_v2: { args: ["ptr", "u64"], returns: "i32" },
  cuMemFree_v2: { args: ["u64"], returns: "i32" },
  cuMemcpyHtoD_v2: { args: ["u64", "ptr", "u64"], returns: "i32" },
  cuMemcpyDtoH_v2: { args: ["ptr", "u64", "u64"], returns: "i32" },
  cuLaunchKernel: { args: ["u64", "u32", "u32", "u32", "u32", "u32", "u32", "u32", "ptr", "ptr", "ptr"], returns: "i32" },
}).symbols;

const ck = (r: number, what: string) => { if (r !== 0) throw new Error(`CUDA ${what} failed (error ${r})`); };
const cstr = (s: string) => new TextEncoder().encode(s + "\0");

/** Is there a CUDA driver and at least one device? Cheap: loads the driver and counts devices, creates no context. */
export const cudaAvailable = () => {
  try { const c = lib(), n = new Int32Array(1); return c.cuInit(0) === 0 && c.cuDeviceGetCount(n) === 0 && n[0]! > 0; } catch { return false; }
};

/** The name of device 0, for the studio. */
export const cudaName = () => { const c = lib(), dev = new Int32Array(1), name = new Uint8Array(128); c.cuInit(0); c.cuDeviceGet(dev, 0); c.cuDeviceGetName(name, 128, dev[0]!); return new TextDecoder().decode(name).split("\0")[0]!; };

const slot = () => ({ p: 0n, bytes: 0 });

/** Created lazily: the context belongs to the thread that first calls `matmul` (a worker process, normally). */
export const cuda = (): Backend & { init(): void } => {
  let c: ReturnType<typeof lib>, fn = 0n;
  const a = slot(), b = slot(), o = slot(), params = new BigUint64Array(9), ints = new Uint32Array(6), ptrs = new BigUint64Array(3), cell = new BigUint64Array(1);
  params.set([BigInt(ptr(ptrs, 0)), BigInt(ptr(ptrs, 8)), BigInt(ptr(ptrs, 16))]);
  for (let i = 0; i < 6; i++) params[3 + i] = BigInt(ptr(ints, i * 4));
  const init = () => {
    if (fn) return;
    c = lib();
    const dev = new Int32Array(1), ctx = new BigUint64Array(1), mod = new BigUint64Array(1);
    ck(c.cuInit(0), "init"); ck(c.cuDeviceGet(dev, 0), "device"); ck(c.cuCtxCreate_v2(ctx, 0, dev[0]!), "context");
    ck(c.cuModuleLoadData(mod, cstr(PTX)), "kernel load"); ck(c.cuModuleGetFunction(cell, mod[0]!, cstr("matmul")), "kernel lookup");
    fn = cell[0]!;
  };
  /** Device buffers only grow, so a training loop with repeating shapes allocates nothing after the first step. */
  const need = (s: ReturnType<typeof slot>, bytes: number) => {
    if (bytes <= s.bytes) return s.p;
    if (s.p) c.cuMemFree_v2(s.p);
    const size = Math.max(bytes, Math.floor(s.bytes * 1.5));
    ck(c.cuMemAlloc_v2(cell, size), "alloc"); s.p = cell[0]!; s.bytes = size;
    return s.p;
  };
  return {
    id: "cuda",
    init,
    matmul(out, x, y, M, K, N, ta, tb, acc) {
      init();
      const pa = need(a, M * K * 4), pb = need(b, K * N * 4), po = need(o, M * N * 4);
      ck(c.cuMemcpyHtoD_v2(pa, x, M * K * 4), "upload"); ck(c.cuMemcpyHtoD_v2(pb, y, K * N * 4), "upload");
      if (acc) ck(c.cuMemcpyHtoD_v2(po, out, M * N * 4), "upload");
      ptrs.set([po, pa, pb]); ints.set([M, K, N, +ta, +tb, +acc]);
      ck(c.cuLaunchKernel(fn, Math.ceil(N / 16), Math.ceil(M / 16), 1, 16, 16, 1, 0, null, params, null), "launch");
      ck(c.cuMemcpyDtoH_v2(out, po, M * N * 4), "download"); // blocks until the kernel is done
    },
  };
};
