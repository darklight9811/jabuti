import { expect, test } from "bun:test";
import { getWeights } from "../model/index.ts";
import { Coordinator, httpLink, runWorker, serveHttp, sync, type JobConfig } from "./index.ts";

const job: JobConfig = {
  model: { vocab: 256, ctx: 16, dim: 16, heads: 2, layers: 1 }, seed: 1, lr: 5e-3, steps: 30, batch: 4,
  sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) }],
  mixture: { id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] },
};

test("two workers train one model over HTTP with sync averaging", async () => {
  const c = new Coordinator(job, sync()), server = serveHttp(c), url = `http://localhost:${server.port}`;
  const [a, b] = await Promise.all([runWorker(httpLink(url)), runWorker(httpLink(url))]);
  server.stop(true);
  expect(c.step).toBe(30);
  expect(a.steps).toBe(30);
  expect(b.steps).toBe(30);
  expect(c.history.at(-1)!.loss).toBeLessThan(c.history[0]!.loss);
  expect(getWeights(a.model)).toEqual(getWeights(c.model)); // everyone ends on the same weights
  expect(getWeights(b.model)).toEqual(getWeights(c.model));
});
