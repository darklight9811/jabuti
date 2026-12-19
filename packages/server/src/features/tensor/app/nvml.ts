import { dlopen, ptr } from "bun:ffi";

/**
 * Free memory on the first GPU as the driver sees it for the whole machine (what nvidia-smi shows). CUDA's own `cuMemGetInfo` is a per-process view:
 * on Windows it does not reliably move when another program takes or frees memory, so it cannot tell when to speed up again.
 * `undefined` when the management library is not there.
 */
let read: (() => number) | null | undefined;
export const nvmlFree = (): number | undefined => {
  if (read === undefined) {
    try {
      const n = dlopen(process.platform === "win32" ? "nvml.dll" : "libnvidia-ml.so.1", {
        nvmlInit_v2: { args: [], returns: "i32" },
        nvmlDeviceGetHandleByIndex_v2: { args: ["u32", "ptr"], returns: "i32" },
        nvmlDeviceGetMemoryInfo: { args: ["u64", "ptr"], returns: "i32" },
      }).symbols;
      const handle = new BigUint64Array(1),
        info = new BigUint64Array(3); // total, free, used
      if (n.nvmlInit_v2() !== 0 || n.nvmlDeviceGetHandleByIndex_v2(0, ptr(handle)) !== 0) throw new Error("no NVML device");
      read = () => (n.nvmlDeviceGetMemoryInfo(handle[0]!, ptr(info)) === 0 ? Number(info[1]) : NaN);
    } catch {
      read = null;
    }
  }
  const free = read?.();
  return free === undefined || Number.isNaN(free) ? undefined : free;
};
