import { dlopen, ptr } from "bun:ffi";

/** What the driver says about the first GPU, for the whole machine (what nvidia-smi shows): memory in bytes, `busy` = percent of the last moment the GPU was computing.
 *  CUDA's own `cuMemGetInfo` is a per-process view: on Windows it does not reliably move when another program takes or frees memory, so it cannot tell when to speed up again.
 *  `undefined` when the management library is not there. */
export type Gpu = { busy: number; used: number; total: number };
let read: (() => (Gpu & { free: number }) | undefined) | null | undefined;
const nvml = () => {
  if (read === undefined) {
    try {
      const n = dlopen(process.platform === "win32" ? "nvml.dll" : "libnvidia-ml.so.1", {
        nvmlInit_v2: { args: [], returns: "i32" },
        nvmlDeviceGetHandleByIndex_v2: { args: ["u32", "ptr"], returns: "i32" },
        nvmlDeviceGetMemoryInfo: { args: ["u64", "ptr"], returns: "i32" },
        nvmlDeviceGetUtilizationRates: { args: ["u64", "ptr"], returns: "i32" },
      }).symbols;
      const handle = new BigUint64Array(1),
        info = new BigUint64Array(3), // total, free, used
        rates = new Uint32Array(2); // gpu, memory
      if (n.nvmlInit_v2() !== 0 || n.nvmlDeviceGetHandleByIndex_v2(0, ptr(handle)) !== 0) throw new Error("no NVML device");
      read = () =>
        n.nvmlDeviceGetMemoryInfo(handle[0]!, ptr(info)) === 0 && n.nvmlDeviceGetUtilizationRates(handle[0]!, ptr(rates)) === 0
          ? { total: Number(info[0]), free: Number(info[1]), used: Number(info[2]), busy: rates[0]! }
          : undefined;
    } catch {
      read = null;
    }
  }
  return read?.();
};
export const nvmlFree = (): number | undefined => nvml()?.free;
export const nvmlGpu = (): Gpu | undefined => {
  const g = nvml();
  return g && { busy: g.busy, used: g.used, total: g.total };
};
