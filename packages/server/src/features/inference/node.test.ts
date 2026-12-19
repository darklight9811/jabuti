import { expect, test } from "bun:test";
import { Coordinator, httpLink, runWorker, serveHttp, sync } from "../distributed/index.ts";
import { demoJob } from "../simulator/index.ts";
import { startInferenceNode } from "./app/node.ts";

test("inference-only node follows the coordinator's weights, answers /generate, and never counts as a worker", async () => {
  const c = new Coordinator(demoJob({ steps: 6 }), sync()),
    srv = serveHttp(c),
    url = `http://localhost:${srv.port}`;
  const node = await startInferenceNode({ url, refreshMs: 50 });
  expect(node.step).toBe(0);
  await runWorker(httpLink(url));
  await node.refresh();
  expect(node.step).toBe(6);
  expect(c.workers.size).toBe(1); // only the trainer
  const r = (await (await fetch(`http://localhost:${node.server.port}/generate`, { method: "POST", body: JSON.stringify({ prompt: "abc", n: 20 }) })).json()) as { text: string; step: number };
  expect(r.text.startsWith("abc")).toBe(true);
  expect(r.text.length).toBeGreaterThan(5);
  expect(r.step).toBe(6);
  node.stop();
  srv.stop(true);
}, 30_000);
