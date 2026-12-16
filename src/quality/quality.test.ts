import { expect, test } from "bun:test";
import { runQuality } from "./index.ts";

test("reference parity, gradient parity, loss-curve fixture and numerical stability", () => {
  const checks = runQuality();
  expect(checks.length).toBe(8);
  for (const c of checks) expect(c.ok, `${c.name}: ${c.value} (tol ${c.tol})`).toBe(true);
});
