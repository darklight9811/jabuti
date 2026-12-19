import { expect, test } from "bun:test";
import { getWeights } from "../model/index.ts";
import { asynchronous, connect, Coordinator, httpLink, runWorker, serveHttp, serveWs, sync, type JobConfig } from "./index.ts";

const job: JobConfig = {
  model: { vocab: 256, ctx: 16, dim: 16, heads: 2, layers: 1 },
  seed: 1,
  lr: 5e-3,
  steps: 30,
  batch: 4,
  sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) }],
  mixture: { id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] },
};

test("two workers train one model over HTTP with sync averaging", async () => {
  const c = new Coordinator(job, sync()),
    server = serveHttp(c),
    url = `http://localhost:${server.port}`;
  const [a, b] = await Promise.all([runWorker(httpLink(url)), runWorker(httpLink(url))]);
  server.stop(true);
  expect(c.step).toBe(30);
  expect(a.steps).toBe(30);
  expect(b.steps).toBe(30);
  expect(c.history.at(-1)!.loss).toBeLessThan(c.history[0]!.loss);
  expect(getWeights(a.model)).toEqual(getWeights(c.model)); // everyone ends on the same weights
  expect(getWeights(b.model)).toEqual(getWeights(c.model));
});

test("WebSocket transport + async strategy", async () => {
  const c = new Coordinator({ ...job, steps: 40 }, asynchronous()),
    server = serveWs(c);
  const url = `ws://localhost:${server.port}/ws`;
  const [a, b] = await Promise.all([runWorker(connect(url)), runWorker(connect(url))]);
  server.stop(true);
  expect(c.step).toBe(40);
  expect(a.steps + b.steps).toBeGreaterThanOrEqual(40);
  expect(c.history.at(-1)!.loss).toBeLessThan(c.history[0]!.loss);
});

test("WebSocket transport with sync strategy ends in agreement", async () => {
  const c = new Coordinator({ ...job, steps: 10 }, sync()),
    server = serveWs(c);
  const url = `ws://localhost:${server.port}/ws`;
  const [a] = await Promise.all([runWorker(connect(url)), runWorker(connect(url))]);
  server.stop(true);
  expect(getWeights(a.model)).toEqual(getWeights(c.model));
});

test("workers report phase stats and the coordinator splits barrier wait from transfer", async () => {
  const c = new Coordinator({ ...job, steps: 6 }, sync()),
    server = serveHttp(c),
    url = `http://localhost:${server.port}`;
  await Promise.all([runWorker(httpLink(url)), runWorker(httpLink(url))]);
  server.stop(true);
  const [w] = [...c.workerStats.values()];
  expect(c.workerStats.size).toBe(2);
  expect(w!.forward).toBeGreaterThan(0);
  expect(w!.tokens).toBeGreaterThan(0);
  expect("net.wait" in w!).toBe(true);
});
