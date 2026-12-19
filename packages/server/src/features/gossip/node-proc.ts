// A gossip node as its own OS process, for the multi-process test: bun node-proc.ts <name> <seed> <rounds> [bootstrap-url]
// stdout: "url <u>", then "start <b64 weights>", then (after the rounds) "done <loss> <b64 weights>"; it keeps serving until stdin closes.
import { GossipNode, GossipPeer, Swarm } from "./index.ts";

const [name, seed, rounds, boot] = process.argv.slice(2) as [string, string, string, string?];
const grp = name === "c" ? "xyz" : "abc"; // c holds different data from a and b, so isolated it drifts away from them
const sw = await Swarm.create({ groups: [{ name: grp, text: `${grp} `.repeat(120) }], peers: 1, model: { ctx: 16, dim: 16, heads: 2, layers: 1 }, lr: 1e-2, seed: +seed });
const p = sw.alive()[0]!,
  node = new GossipNode(new GossipPeer(name, grp, p.model, (sw as any).evalData.get(grp), 1e-2), boot ? [boot] : [], { local: 2 });
const b64 = (w: Float32Array) => Buffer.from(w.buffer, w.byteOffset, w.byteLength).toString("base64");
node.start();
console.log(`url ${node.url}`);
console.log(`start ${b64(node.peer.weights())}`);
for (let i = 0; i < +rounds; i++) {
  await node.tick();
  await Bun.sleep(40);
}
console.log(`done ${node.peer.loss} ${b64(node.peer.weights())}`);
for await (const _ of Bun.stdin.stream()); // keep answering the others until the parent closes stdin
node.stop();
