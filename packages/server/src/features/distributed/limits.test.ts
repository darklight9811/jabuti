import { expect, test } from "bun:test";
import { runPhase } from "../training/api/routes.ts";
import { workerError } from "../../context.ts";
import { COORDINATOR_LIMITS } from "./index.ts";
import { leaner, memoryMode, PROBE_STEPS, Recovery } from "../training/app/step.ts";
import type { GPTConfig } from "../model/index.ts";

test("a coordinator accepts a push bigger than Bun's 128 MB default", async () => {
  const s = Bun.serve({ port: 0, ...COORDINATOR_LIMITS, fetch: async (r) => new Response(String((await r.arrayBuffer()).byteLength)) });
  try {
    expect(await (await fetch(`http://localhost:${s.port}`, { method: "POST", body: new Uint8Array(140 * 2 ** 20) })).text()).toBe(String(140 * 2 ** 20));
  } finally {
    s.stop(true);
  }
}, 30_000);

test("the run says when nothing is computing, and a dead worker's error is kept", () => {
  expect(runPhase({ done: false, step: 0, joined: 1, spawned: 1, alive: 0 }).stalled).toBe(true);
  expect(runPhase({ done: false, step: 0, joined: 1, spawned: 1, alive: 1 }).phase).toContain("first step");
  expect(runPhase({ done: false, step: 0, joined: 0, spawned: 0, alive: 0 }).phase).toContain("Waiting");
  expect(workerError("34 | code\nTypeError: ECONNRESET: closed\n  at push\nBun v1")).toBe("TypeError: ECONNRESET: closed");
  expect(workerError("")).toContain("no error output");
});

test("memory safe mode steps down until the run fits, and gives up with a clear message", () => {
  const cfg = { vocab: 8, ctx: 8, dim: 8, heads: 2, layers: 1 } as GPTConfig,
    seen: string[] = [];
  while (leaner(cfg, 4)) seen.push(memoryMode(cfg));
  expect(seen.slice(0, 4)).toEqual(["2 sequence(s) per pass", "1 sequence(s) per pass", "1 sequence(s) per pass, block recompute", "1 sequence(s) per pass, block recompute, head recompute"]);
  expect(cfg.lossChunk).toBe(64);
});

test("safe mode steps back up rarely, waits longer after a failed try, and in greedy mode returns at once when borrowed memory is given back", () => {
  const cfg = { microBatch: 1 } as GPTConfig,
    r = new Recovery();
  const run = (n: number, others?: number) => {
    for (let i = 0; i < n; i++) {
      r.before(cfg, others);
      r.fit();
    }
  };
  r.steppedDown({ microBatch: 4 });
  run(PROBE_STEPS);
  expect(cfg.microBatch).toBe(1); // not yet
  r.before(cfg);
  expect(cfg.microBatch).toBe(4); // one try
  cfg.microBatch = 1;
  r.steppedDown({ microBatch: 4 }); // it did not fit
  expect(r.wait).toBe(2 * PROBE_STEPS);

  const GB = 2 ** 30;
  for (const greedy of [false, true]) {
    const c = { microBatch: 4, greedyMemory: greedy } as GPTConfig,
      w = new Recovery();
    for (let i = 0; i < 5; i++) expect(w.before(c, 4 * GB)).toBe(false);
    expect(w.before(c, 2 * GB)).toBe(true); // another program took 2 GB: give the pool back
    c.microBatch = 1;
    w.steppedDown({ microBatch: 4 });
    w.fit();
    w.before(c, GB); // our own smaller footprint and the other program: this is the new baseline
    w.before(c, GB);
    expect(c.microBatch).toBe(1);
    w.before(c, 3 * GB); // it gave the memory back: only greedy mode jumps at once
    expect(c.microBatch).toBe(greedy ? 4 : 1);
  }
});
