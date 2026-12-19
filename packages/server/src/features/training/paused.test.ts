import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Coordinator, sync, type JobConfig } from "../distributed/index.ts";
import { getWeights } from "../model/index.ts";
import { registerCuda } from "../tensor/index.ts";
import { levelOf, levelSteps } from "./helpers/levels.ts";
import { listPaused, loadPaused, removePaused, savePaused } from "./io/paused.ts";

// on an NVIDIA GPU the optimizer moments live on the device, a different path to save and load
const backendIds = registerCuda() ? ["cpu", "cuda"] : ["cpu"];

test.each(backendIds)("a paused run resumed from disk ends up exactly where an uninterrupted one does (%s)", async (backend) => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-paused-"));
  try {
    const model = { vocab: 16, ctx: 8, dim: 8, heads: 2, layers: 1 };
    const job = { model, seed: 1, lr: 0.01, steps: 6, batch: 1, backend, sources: [], mixture: { id: "m", entries: [] } } as unknown as JobConfig;
    const make = () => new Coordinator(job, sync());
    const grads = (step: number) => Float32Array.from({ length: getWeights(make().model, true).length }, (_, i) => Math.sin(i + step));
    const train = (c: Coordinator, to: number) => {
      while (c.step < to) c.apply(grads(c.step));
      return c;
    };
    const whole = train(make(), 6);
    const half = train(make(), 3);
    await savePaused(dir, { id: "m-1", body: { mixture: "m" }, model, step: half.step, steps: 6, levelSteps: 2, startedAt: 1, savedAt: 2 }, half.snapshot());
    expect((await listPaused(dir)).map((r) => [r.id, r.step])).toEqual([["m-1", 3]]);
    const saved = await loadPaused(dir, "m-1");
    const resumed = make();
    resumed.restore(saved.snapshot);
    train(resumed, 6);
    expect(getWeights(resumed.model)).toEqual(getWeights(whole.model));
    expect(resumed.history.map((h) => h.step)).toEqual([0, 1, 2, 3, 4, 5]);
    removePaused(dir, "m-1");
    expect(await listPaused(dir)).toEqual([]);
    expect(() => removePaused(dir, "../x")).toThrow("no such paused run");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a level is about an hour of steps", () => {
  const history = Array.from({ length: 30 }, (_, i) => ({ at: i * 1000 }));
  expect(levelSteps(history.slice(0, 20))).toBe(0);
  expect(levelSteps(history)).toBe(3600);
  expect(levelOf(0, 3600, 20000)).toEqual({ level: 1, levels: 6, steps: 3600 });
  expect(levelOf(20000, 3600, 20000)?.level).toBe(6);
});
