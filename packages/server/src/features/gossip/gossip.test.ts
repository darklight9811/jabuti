import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chunkRoutes, ChunkStore, fetchRef, materialize, readManifest } from "../chunks/index.ts";
import { loadCheckpoint } from "../training/index.ts";
import { GossipNode, GossipPeer, Swarm } from "./index.ts";

const model = { ctx: 16, dim: 16, heads: 2, layers: 1 };
const groups = [
  { name: "abc", text: "abcabcabc ".repeat(60) },
  { name: "xyz", text: "xyzxyzxyz ".repeat(60) },
];
const tmp = () => mkdtempSync(join(tmpdir(), "jabuti-gossip-"));

test("gossip without a coordinator: peers on different data pull together; cutting the wire keeps them apart", async () => {
  const run = async (dropRate: number) => {
    const s = await Swarm.create({ groups, peers: 6, model, dropRate, lr: 1e-2 });
    for (let i = 0; i < 25; i++) await s.step();
    return s;
  };
  const [g, cut] = [await run(0), await run(1)];
  expect(g.history.at(-1)!.global).toBeLessThan(g.history[0]!.global); // learns
  expect(g.history.at(-1)!.spread).toBeLessThan(cut.history.at(-1)!.spread * 0.5); // and agrees
  expect(g.edges.length).toBeGreaterThan(0);
  expect(cut.edges.length).toBe(0);
}, 60_000);

test("peers join and leave mid-run: a newcomer starts from the swarm's weights and the swarm keeps training", async () => {
  const s = await Swarm.create({ groups, peers: 4, model, lr: 1e-2 });
  for (let i = 0; i < 15; i++) await s.step();
  const before = s.history.at(-1)!.global,
    fresh = await s.addPeer("abc"),
    pre = fresh.weights();
  const donor = s.alive()[0]!.weights();
  expect(pre).toEqual(donor); // downloaded, not random
  s.remove("p1");
  s.remove("p2");
  for (let i = 0; i < 10; i++) await s.step();
  expect(s.alive().length).toBe(3);
  expect(s.history.at(-1)!.global).toBeLessThan(before * 1.2);
  expect(Number.isFinite(s.history.at(-1)!.spread)).toBe(true);
}, 60_000);

test("real HTTP nodes: learn each other through peer exchange, converge, and refuse NaN weights", async () => {
  const mk = async (name: string, boot: string[]) => {
    const sw = await Swarm.create({ groups: [groups[0]!], peers: 1, model, lr: 1e-2, seed: name.length });
    const p = sw.alive()[0]!,
      n = new GossipNode(new GossipPeer(name, "abc", p.model, (sw as any).evalData.get("abc"), 1e-2), boot, { local: 2 });
    n.start();
    return n;
  };
  const a = await mk("a", []),
    b = await mk("b", [a.url]),
    c = await mk("c", [b.url]);
  b.known.add(a.url); // c only knows b at first
  for (let i = 0; i < 12; i++) await Promise.all([a, b, c].map((n) => n.tick()));
  expect(c.known.has(a.url)).toBe(true); // learned a through b's replies
  const dist = (x: Float32Array, y: Float32Array) => Math.sqrt(x.reduce((s, v, i) => s + (v - y[i]!) ** 2, 0));
  expect(dist(a.peer.weights(), c.peer.weights())).toBeLessThan(0.5);
  const w = a.peer.weights(),
    bad = await fetch(`${a.url}/gossip`, { method: "POST", body: new Float32Array(w.length).fill(NaN) as unknown as BodyInit });
  expect(bad.status).toBe(400);
  expect(await fetch(`${a.url}/gossip`, { method: "POST", body: new Float32Array(3) as unknown as BodyInit }).then((r) => r.status)).toBe(400);
  expect(a.peer.weights()).toEqual(w); // nothing leaked in
  [a, b, c].forEach((n) => n.stop());
}, 60_000);

test("rotating publisher: turns rotate, and the ref downloads byte-exact", async () => {
  const store = new ChunkStore(tmp()),
    s = await Swarm.create({ groups, peers: 3, model, lr: 1e-2, publishEvery: 3, store });
  for (let i = 0; i < 9; i++) await s.step();
  expect(s.published.map((p) => p.step)).toEqual([3, 6, 9]);
  expect(new Set(s.published.map((p) => p.publisher)).size).toBe(3); // everyone had a turn
  const sc = s.published[0]!;
  const seeder = Bun.serve({ port: 0, fetch: async (r) => (await chunkRoutes(store)(r)) ?? new Response("no", { status: 404 }) }),
    leech = new ChunkStore(tmp());
  const { manifest } = await fetchRef(leech, sc.ref, [`http://localhost:${seeder.port}`]),
    dir = tmp();
  await materialize(leech, manifest, dir);
  const { model: m, step } = await loadCheckpoint(join(dir, manifest.files[0]!.path));
  expect(step).toBe(3);
  expect(m.cfg.dim).toBe(16);
  seeder.stop(true);
  expect((await readManifest(store, sc.ref))!.kind).toBe("base");
}, 60_000);

/** Three node processes (a <- b <- c bootstrap chain, or all alone); returns how far apart a's and c's weights end up. */
const trio = async (connected: boolean) => {
  const procs: ReturnType<typeof Bun.spawn>[] = [],
    lines = new Map<number, string[]>(),
    waiters: (() => void)[] = [];
  const spawn = (i: number, name: string, seed: number, boot?: string) => {
    const p = Bun.spawn(["bun", join(import.meta.dir, "node-proc.ts"), name, String(seed), "25", ...(boot && connected ? [boot] : [])], { stdin: "pipe", stdout: "pipe", stderr: "inherit" });
    procs.push(p);
    lines.set(i, []);
    (async () => {
      let buf = "";
      for await (const c of p.stdout as ReadableStream<Uint8Array>) {
        buf += new TextDecoder().decode(c);
        const ls = buf.split("\n");
        buf = ls.pop()!;
        lines.get(i)!.push(...ls);
        waiters.forEach((w) => w());
      }
    })();
  };
  const until = async (i: number, prefix: string) => {
    const t0 = Date.now();
    for (;;) {
      const l = lines.get(i)!.find((x) => x.startsWith(prefix));
      if (l) return l.slice(prefix.length + 1);
      if (Date.now() - t0 > 50_000) throw new Error(`process ${i} never printed ${prefix}`);
      await new Promise<void>((r) => {
        waiters.push(r);
        setTimeout(r, 200);
      });
    }
  };
  const f32 = (b64: string) => {
    const b = Buffer.from(b64, "base64");
    return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  };
  try {
    spawn(0, "a", 1);
    const a = await until(0, "url");
    spawn(1, "b", 2, a);
    const b = await until(1, "url");
    spawn(2, "c", 3, b); // c knows only b
    const end = await Promise.all([0, 1, 2].map(async (i) => (await until(i, "done")).split(" ")));
    expect(end.every((e) => Number.isFinite(+e[0]!))).toBe(true);
    const x = f32(end[0]![1]!),
      y = f32(end[2]![1]!);
    return Math.sqrt(x.reduce((s, v, k) => s + (v - y[k]!) ** 2, 0));
  } finally {
    for (const p of procs) {
      try {
        (p.stdin as { end(): void }).end();
      } catch {}
      setTimeout(() => p.kill(), 1000);
    }
  }
};

test("issue 24: three separate OS processes, no coordinator, pull their weights together through gossip (isolated ones drift apart)", async () => {
  const gossiping = await trio(true),
    alone = await trio(false);
  expect(gossiping).toBeLessThan(alone / 2);
}, 180_000);
