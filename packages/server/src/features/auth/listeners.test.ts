import { expect, test } from "bun:test";
import { Coordinator, serveHttp, sync } from "../distributed/index.ts";
import { GossipNode, GossipPeer, httpWire, Swarm } from "../gossip/index.ts";
import { startInferenceNode } from "../inference/app/node.ts";
import { Relay, relayServer } from "../network/index.ts";
import { demoJob } from "../simulator/index.ts";
import { joinHeaders } from "./index.ts";

test("gossip: only peers holding the swarm's key read or change the weights", async () => {
  const sw = await Swarm.create({ groups: [{ name: "abc", text: "abc ".repeat(120) }], peers: 1, model: { ctx: 16, dim: 16, heads: 2, layers: 1 }, lr: 1e-2, seed: 1 });
  const p = sw.alive()[0]!,
    node = new GossipNode(new GossipPeer("a", "abc", p.model, (sw as any).evalData.get("abc"), 1e-2), [], { key: "swarm" });
  node.start();
  const before = node.peer.weights().slice(),
    zeros = new Float32Array(before.length);
  expect((await fetch(`${node.url}/gossip/info`)).status).toBe(401);
  expect(await httpWire.exchange(node.url, "x", zeros, "wrong")).toBeNull();
  expect(node.peer.weights()).toEqual(before);
  expect((await httpWire.exchange(node.url, "x", zeros, "swarm"))?.avg.length).toBe(before.length);
  const running = node.run(1e9).catch(() => {}); // a lone peer busy training still answers
  expect((await fetch(`${node.url}/gossip/info`, { headers: joinHeaders("swarm"), signal: AbortSignal.timeout(5000) })).status).toBe(200);
  node.peer.train = () => {
    throw new Error("stop");
  };
  await running;
  node.stop();
});

test("inference node: needs the key to follow a run and to be asked for text", async () => {
  const srv = serveHttp(new Coordinator(demoJob({ steps: 2 }), sync()), 0, "run"),
    url = `http://localhost:${srv.port}`;
  await expect(startInferenceNode({ url, key: "wrong" })).rejects.toThrow("join key");
  const node = await startInferenceNode({ url, key: "run" }),
    own = `http://localhost:${node.server.port}`;
  expect((await fetch(`${own}/info`)).status).toBe(401);
  expect((await fetch(`${own}/generate`, { method: "POST", body: "{}" })).status).toBe(401);
  expect((await fetch(`${own}/info`, { headers: joinHeaders("run") })).status).toBe(200);
  node.stop();
  srv.stop(true);
});

test("relay: no circuits without the key", async () => {
  const rs = relayServer(new Relay(), 0, "mesh"),
    url = `http://127.0.0.1:${rs.server.port}/circuit`;
  const open = (headers: Record<string, string>) => fetch(url, { method: "POST", headers: { "x-node": "A", ...headers }, body: JSON.stringify({ to: "B" }) });
  expect((await open({})).status).toBe(401);
  expect((await open(joinHeaders("mesh"))).status).toBe(200);
  rs.stop();
});
