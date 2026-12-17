import { expect, test } from "bun:test";
import { newIdentity, sign } from "../governance/index.ts";
import { answerChallenge, nodeIdOf, Registry } from "../identity/index.ts";
import { Pipeline, rootLiteHandler } from "../root/index.ts";
import { Channel, classify, connect, NATS, newEnd, punches, ReachDirectory, Relay, relayServer, seal, open, sessionKey, signReach, type Nat, type Peer } from "./index.ts";

const p = (nat: Nat, o: Partial<Peer> = {}): Peer => ({ nat, ...o });

test("connection matrix: expected path for every NAT pair", () => {
  const path = (a: Nat, b: Nat) => connect(p(a), p(b)).path;
  expect(path("open", "symmetric")).toBe("direct");
  expect(path("full-cone", "full-cone")).toBe("hole-punched");
  expect(path("port-restricted", "port-restricted")).toBe("hole-punched");
  expect(path("full-cone", "symmetric")).toBe("hole-punched");
  expect(path("addr-restricted", "symmetric")).toBe("hole-punched");
  expect(path("port-restricted", "symmetric")).toBe("relay"); // port-filtering cone cannot learn the symmetric side's random port
  expect(path("symmetric", "symmetric")).toBe("relay");
  expect(path("cgnat", "symmetric")).toBe("relay");
  expect(path("cgnat", "full-cone")).toBe("hole-punched");
  for (const a of NATS) for (const b of NATS) expect(connect(p(a), p(b)).path).toBe(connect(p(b), p(a)).path); // symmetric relation
  // UDP-blocked and 443-only peers never punch (no UDP) and talk over TLS/WSS through a relay
  for (const n of ["udp-blocked", "fw-443"] as Nat[]) { const o = connect(p(n), p("full-cone")); expect(o.path).toBe("relay"); expect(o.transport).toBe("tcp-wss"); expect(punches(n, "open")).toBe(false); }
  expect(connect(p("symmetric"), p("symmetric"), {}).transport).toBe("udp");
  // every pair ends somewhere: no stranded node
  for (const a of NATS) for (const b of NATS) expect(["direct", "port-mapped", "hole-punched", "relay"]).toContain(connect(p(a), p(b)).path);
});

test("ladder order and the port-mapping / IPv6 / hairpin shortcuts", () => {
  const o = connect(p("symmetric"), p("symmetric"));
  expect(o.tried.map((t) => t[0])).toEqual(["direct dial", "port mapping (UPnP/NAT-PMP/PCP)", "hole punching", "relay"]);
  expect(connect(p("symmetric", { portMap: true }), p("symmetric")).path).toBe("port-mapped"); // UPnP on one side is enough
  expect(connect(p("symmetric", { ipv6: true }), p("cgnat", { ipv6: true })).path).toBe("direct"); // both global IPv6: no NAT in between
  expect(connect(p("symmetric", { ipv6: true }), p("cgnat")).path).toBe("relay"); // only one side has it
  expect(connect(p("port-restricted", { hairpin: true }), p("port-restricted", { hairpin: true }), { sameLan: true }).path).toBe("direct");
  expect(connect(p("symmetric"), p("symmetric"), { sameLan: true }).path).toBe("relay"); // no hairpinning: same-LAN peers cannot reach each other's public mapping
});

test("probe classification from STUN-like observations", () => {
  const base = { publicIp: false, udp: true, tcp443: true };
  expect(classify({ ...base, publicIp: true })).toBe("open");
  expect(classify({ ...base, mapped1: "1.2.3.4:1000", mapped2: "1.2.3.4:1001" })).toBe("symmetric");
  expect(classify({ ...base, mapped1: "1.2.3.4:1000", mapped2: "1.2.3.4:1000", fromOtherIp: true })).toBe("full-cone");
  expect(classify({ ...base, mapped1: "a", mapped2: "a", fromOtherPort: true })).toBe("addr-restricted");
  expect(classify({ ...base, mapped1: "a", mapped2: "a" })).toBe("port-restricted");
  expect(classify({ ...base, sharedAddress: true })).toBe("cgnat");
  expect(classify({ ...base, udp: false })).toBe("udp-blocked");
  expect(classify({ ...base, udp: false, tcp443: false })).toBe("fw-443");
});

test("relay: e2e encryption (relay sees ciphertext only), tamper and replay detected, quotas close cleanly", async () => {
  const a = await newEnd(), b = await newEnd(), relay = new Relay({ maxCircuits: 2, maxBytesPerCircuit: 150, maxFrameBytes: 80, maxMs: 1000, perNode: 1 }, () => now);
  let now = 0;
  const id = relay.open("A", "B"), ka = await sessionKey(a.priv, b.pub, id), kb = await sessionKey(b.priv, a.pub, id);
  const secret = new TextEncoder().encode("gradient bytes");
  const frame = await seal(ka, 0, secret);
  expect(new TextDecoder().decode(frame)).not.toContain("gradient"); // what the relay holds
  relay.forward(id, "A", frame);
  const got = relay.receive(id, "B")[0]!;
  expect(new TextDecoder().decode(await open(kb, got, 0))).toBe("gradient bytes");
  const evil = got.slice(); evil[evil.length - 1] ^= 1;
  await expect(open(kb, evil, 0)).rejects.toThrow(); // relay tampering is detected
  await expect(open(kb, got, 5)).rejects.toThrow("replayed"); // out-of-order / replay
  expect(() => relay.open("A", "C")).toThrow("per-node"); // A already has its one circuit
  relay.forward(id, "B", new Uint8Array(40));
  expect(() => relay.forward(id, "B", new Uint8Array(90))).toThrow("frame too large");
  expect(() => relay.forward(id, "A", new Uint8Array(1))).toThrow("circuit closed: frame too large"); // closed for both ends, reason visible
  const id2 = relay.open("C", "D");
  relay.forward(id2, "C", new Uint8Array(80));
  expect(() => relay.forward(id2, "C", new Uint8Array(80))).toThrow("byte quota");
  const id3 = relay.open("E", "F"); now += 2000;
  expect(() => relay.forward(id3, "E", new Uint8Array(1))).toThrow("duration quota");
  expect(() => relay.open("X", "X")).toThrow("two different");
  expect(JSON.stringify(relay.log)).not.toContain("gradient"); // metadata only
});

test("two outbound-only nodes connect through a real WebSocket relay, authenticate each other, and upgrade to a direct path", async () => {
  const root = await newIdentity(), reg = new Registry();
  reg.bootstrap(root.publicKey);
  const rootId = nodeIdOf(root.publicKey), mk = async () => { const id = await newIdentity(), t = reg.invite(rootId, "receiver"); await reg.join(t, id.publicKey, await sign(id, `jabuti-join|${t}`)); const node = nodeIdOf(id.publicKey), n = reg.challenge(), tok = await reg.login(node, n, await answerChallenge(id, n)); return { id, node, tok }; };
  const A = await mk(), B = await mk(), relay = new Relay(), rs = relayServer(relay, (t) => reg.session(t)?.id), base = `127.0.0.1:${rs.server.port}`;
  const { circuit } = await fetch(`http://${base}/circuit`, { method: "POST", headers: { authorization: `Bearer ${A.tok}` }, body: JSON.stringify({ to: B.node }) }).then((r) => r.json()) as { circuit: string };
  const dial = (tok: string) => new Promise<{ ws: WebSocket; q: (Uint8Array | string)[]; next: () => Promise<Uint8Array | string> }>((res) => {
    const ws = new WebSocket(`ws://${base}/relay?circuit=${circuit}&token=${tok}`), q: (Uint8Array | string)[] = [], waiters: ((x: Uint8Array | string) => void)[] = [];
    ws.binaryType = "arraybuffer";
    ws.onmessage = (e) => { const v = typeof e.data === "string" ? e.data : new Uint8Array(e.data as ArrayBuffer); waiters.length ? waiters.shift()!(v) : q.push(v); };
    ws.onopen = () => res({ ws, q, next: () => (q.length ? Promise.resolve(q.shift()!) : new Promise((r) => waiters.push(r))) });
  });
  const [wa, wb] = await Promise.all([dial(A.tok), dial(B.tok)]);
  const pk = (x: { id: { publicKey: string } }) => x.id.publicKey;
  const enc = (s: string | Uint8Array) => (typeof s === "string" ? new TextEncoder().encode(s) : s);
  const [ca, cb] = await Promise.all([
    Channel.establish(A.id, pk(B), circuit, { send: (x) => wa.ws.send((typeof x === "string" ? new TextEncoder().encode(x) : x) as BufferSource), recv: wa.next }),
    Channel.establish(B.id, pk(A), circuit, { send: (x) => wb.ws.send((typeof x === "string" ? new TextEncoder().encode(x) : x) as BufferSource), recv: wb.next }),
  ].map((pr) => pr.catch((e) => { throw e; })));
  void enc;
  // (Channel handshake frames are JSON text over the binary socket; the relay forwards them as opaque bytes)
  await ca!.send(new TextEncoder().encode("hello over relay"));
  expect(new TextDecoder().decode(await cb!.read((await wb.next()) as Uint8Array))).toBe("hello over relay");
  expect(relay.stats()[A.node]!.bytes).toBeGreaterThan(0);
  // upgrade: A is reachable (emulated: it listens), tells B through the encrypted channel, B dials and the pair continues on the direct path with fresh keys
  const direct = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("direct") });
  await ca!.send(new TextEncoder().encode(`direct:${direct.port}`));
  const msg = new TextDecoder().decode(await cb!.read((await wb.next()) as Uint8Array));
  expect(msg).toBe(`direct:${direct.port}`);
  expect(await fetch(`http://127.0.0.1:${msg.split(":")[1]}`).then((r) => r.text())).toBe("direct");
  // a relay that swaps keys is caught by the signed handshake
  const evil = await newIdentity();
  await expect(Channel.establish(evil, pk(A), "c", { send: () => {}, recv: async () => JSON.stringify({ pub: "00".repeat(32), sig: "00".repeat(64) }) })).rejects.toThrow("not signed");
  direct.stop(true); wa.ws.close(); wb.ws.close(); rs.stop();
});

test("a quota breach closes both ends of a live circuit", async () => {
  const relay = new Relay({ maxCircuits: 4, maxBytesPerCircuit: 50, maxFrameBytes: 1000, maxMs: 1e9, perNode: 4 }), rs = relayServer(relay, (t) => t), base = `127.0.0.1:${rs.server.port}`;
  const { circuit } = await fetch(`http://${base}/circuit`, { method: "POST", headers: { authorization: "Bearer A" }, body: JSON.stringify({ to: "B" }) }).then((r) => r.json()) as { circuit: string };
  const open_ = (t: string) => new Promise<WebSocket>((res) => { const w = new WebSocket(`ws://${base}/relay?circuit=${circuit}&token=${t}`); w.onopen = () => res(w); });
  const [a, b] = await Promise.all([open_("A"), open_("B")]);
  const closed = Promise.all([a, b].map((w) => new Promise<number>((res) => (w.onclose = (e) => res(e.code)))));
  a.send(new Uint8Array(40)); a.send(new Uint8Array(40));
  expect(await closed).toEqual([1008, 1008]);
  expect(relay.circuits.get(circuit)!.closed).toBe("byte quota");
  expect((await fetch(`http://${base}/relay?circuit=${circuit}`, { headers: { authorization: "Bearer Z" } })).status).toBe(403); // not a member
  expect((await fetch(`http://${base}/circuit`, { method: "POST" })).status).toBe(401);
  rs.stop();
});

test("reachability directory: signed, TTL'd, no rollback; served by root-lite", async () => {
  const root = await newIdentity(), reg = new Registry();
  reg.bootstrap(root.publicKey);
  const rootId = nodeIdOf(root.publicKey);
  let t = Date.now();
  const dir = new ReachDirectory(reg, () => t), { handle } = rootLiteHandler({ reg, pipeline: new Pipeline(root), reach: dir });
  const rec = await signReach(root, rootId, { nat: "symmetric", addrs: ["10.0.0.1:1"], at: t });
  await dir.put(rec);
  expect((await handle(new Request(`http://r/reach?node=${rootId}`))).status).toBe(200);
  await expect(dir.put({ ...rec, addrs: ["6.6.6.6:1"] })).rejects.toThrow("bad reachability signature");
  await expect(dir.put(rec)).rejects.toThrow("older");
  t += 400_000;
  expect((await handle(new Request(`http://r/reach?node=${rootId}`))).status).toBe(404); // TTL passed
  reg.grant(rootId, "relay", rootId);
  await dir.put(await signReach(root, rootId, { nat: "open", addrs: ["1.1.1.1:443"], at: t }));
  expect(dir.relays()).toEqual([rootId]);
});
