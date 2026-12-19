import { expect, test } from "bun:test";
import { nvmlFree, nvmlGpu } from "./app/nvml.ts";

test("GPU readings make sense where there is an NVIDIA driver, and are absent elsewhere", () => {
  const g = nvmlGpu();
  if (!g) return expect(nvmlFree()).toBeUndefined();
  expect(g.busy).toBeGreaterThanOrEqual(0);
  expect(g.busy).toBeLessThanOrEqual(100);
  expect(g.used).toBeLessThanOrEqual(g.total);
});
