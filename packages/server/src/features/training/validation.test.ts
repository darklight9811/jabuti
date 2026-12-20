import { expect, test } from "bun:test";
import { makeBatcher } from "../datasets/index.ts";
import { Coordinator, httpLink, runWorker, serveHttp, sync, type JobConfig } from "../distributed/index.ts";
import { thinVal } from "./api/routes.ts";

// 'a' everywhere except the last 5%, which is all 'z': training must never see a 'z', validation only sees them
const sources = [{ id: "t", kind: "inline" as const, modality: "text" as const, text: "a".repeat(1900) + "z".repeat(90) }],
  mixture = { id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] };

test("the held-out tail never reaches a training batch", async () => {
  const d = await makeBatcher(sources, mixture, { ctx: 8, B: 256, seed: 1, holdout: true });
  expect(d.validation.length).toBe(8);
  expect(d.validation.every((b) => b.x.includes(122))).toBe(true);
  for (let i = 0; i < 20; i++) expect(d.next().y.includes(122)).toBe(false);
  expect((await makeBatcher(sources, mixture, { ctx: 8, B: 1, seed: 1 })).validation).toEqual([]);
});

test("a run records the held-out loss and reports each new best", async () => {
  const job: JobConfig = { model: { vocab: 256, ctx: 8, dim: 16, heads: 2, layers: 1 }, seed: 1, lr: 5e-3, steps: 30, batch: 4, sources: [{ ...sources[0]!, text: "abc".repeat(700) }], mixture };
  const c = new Coordinator(job, sync()),
    server = serveHttp(c),
    best: number[] = [];
  c.onBest = () => best.push(c.step);
  const url = `http://localhost:${server.port}`;
  await Promise.all([runWorker(httpLink(url)), runWorker(httpLink(url))]);
  server.stop(true);
  expect(c.history.filter((h) => h.val !== undefined).map((h) => h.step)).toEqual([0, 10, 20, 29]);
  expect(best.length).toBeGreaterThan(0);
  expect(best).not.toContain(0);
  expect(new Set(best).size).toBe(best.length); // two workers measured each step, it counted once
});

test("validation points survive thinning", () => {
  const h = Array.from({ length: 1000 }, (_, i) => ({ val: i === 501 ? 2 : undefined }));
  const v = thinVal(h);
  expect(v.filter((x) => x !== null)).toEqual([2]);
});
