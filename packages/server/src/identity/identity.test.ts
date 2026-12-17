import { expect, test } from "bun:test";
import { newIdentity } from "../governance/index.ts";
import { connect, Coordinator, runWorker, serveHttp, serveWs, sync, type JobConfig } from "../distributed/index.ts";
import { answerChallenge, guardNode, nodeIdOf, Registry, signedLink, signMessage, verifyAudit } from "./index.ts";
import { sign } from "../governance/index.ts";

const setup = async (o = {}) => {
  let t = Date.now();
  const clock = { now: () => t, advance: (ms: number) => (t += ms) }, root = await newIdentity(), reg = new Registry(undefined, { now: clock.now, ...o });
  reg.bootstrap(root.publicKey);
  return { reg, root, rootId: nodeIdOf(root.publicKey), clock };
};
const admit = async (reg: Registry, sponsor: string, role = "contributor", o = {}) => {
  const id = await newIdentity(), token = reg.invite(sponsor, role, o);
  await reg.join(token, id.publicKey, await sign(id, `jabuti-join|${token}`));
  return { id, token, nodeId: nodeIdOf(id.publicKey) };
};

test("signed messages: valid passes; tampered payload, bad signature, replay, stale and unknown nodes are rejected", async () => {
  const { reg, root, clock } = await setup(), payload = new Uint8Array([1, 2, 3]);
  const m = await signMessage(root, 5, payload);
  expect((await reg.check(m, payload)).role).toBe("root");
  await expect(reg.check(m, payload)).rejects.toThrow("replayed");
  await expect(reg.check(await signMessage(root, 5, payload), new Uint8Array([9]))).rejects.toThrow("payload does not match");
  const forged = { ...(await signMessage(root, 5, payload)), step: 6 };
  await expect(reg.check(forged, payload)).rejects.toThrow("bad signature");
  const old = await signMessage(root, 5, payload);
  clock.advance(120_000);
  await expect(reg.check(old, payload)).rejects.toThrow("stale");
  const stranger = await newIdentity();
  await expect(reg.check(await signMessage(stranger, 1, payload), payload)).rejects.toThrow("unknown or revoked");
  expect(reg.audit.entries.filter((e) => e.type === "rejected").length).toBeGreaterThanOrEqual(5);
});

test("login: challenge-response gives a session; nonce is single use, tokens expire and die on revocation", async () => {
  const { reg, root, rootId, clock } = await setup();
  const n = reg.challenge(), tok = await reg.login(rootId, n, await answerChallenge(root, n));
  expect(reg.session(tok)!.id).toBe(rootId);
  await expect(reg.login(rootId, n, await answerChallenge(root, n))).rejects.toThrow("challenge");
  const n2 = reg.challenge();
  await expect(reg.login(rootId, n2, await sign(await newIdentity(), "x"))).rejects.toThrow("bad login signature");
  clock.advance(3_600_001);
  expect(reg.session(tok)).toBeUndefined(); // expired
  const bob = await admit(reg, rootId), n3 = reg.challenge(), t3 = await reg.login(bob.nodeId, n3, await answerChallenge(bob.id, n3));
  reg.revoke(bob.nodeId, rootId);
  expect(reg.session(t3)).toBeUndefined();
  const n4 = reg.challenge();
  await expect(reg.login(bob.nodeId, n4, await answerChallenge(bob.id, n4))).rejects.toThrow("revoked");
});

test("invites: single use enforced, expiry, sponsor chain recorded, revoked sponsor cannot admit", async () => {
  const { reg, rootId, clock } = await setup();
  const a = await admit(reg, rootId, "contributor", { uses: 2 }), b = await admit(reg, a.nodeId, "receiver");
  expect(reg.chain(b.nodeId)).toEqual([b.nodeId, a.nodeId, rootId]);
  const id = await newIdentity(), tok = reg.invite(rootId, "receiver");
  await reg.join(tok, id.publicKey, await sign(id, `jabuti-join|${tok}`));
  const id2 = await newIdentity();
  await expect(reg.join(tok, id2.publicKey, await sign(id2, `jabuti-join|${tok}`))).rejects.toThrow("already used");
  const late = reg.invite(rootId, "receiver", { ttlMs: 1000 });
  clock.advance(2000);
  await expect(reg.join(late, id2.publicKey, await sign(id2, `jabuti-join|${late}`))).rejects.toThrow("expired");
  const pending = reg.invite(a.nodeId, "receiver");
  reg.revoke(a.nodeId, rootId);
  await expect(reg.join(pending, id2.publicKey, await sign(id2, `jabuti-join|${pending}`))).rejects.toThrow("sponsor was revoked");
  expect(() => reg.invite(a.nodeId, "receiver")).toThrow("not an active node");
  const stolen = await newIdentity(), tok2 = reg.invite(rootId, "receiver");
  await expect(reg.join(tok2, stolen.publicKey, await sign(id2, `jabuti-join|${tok2}`))).rejects.toThrow("bad join signature"); // token alone is not enough: must hold the key
});

test("revocation flags recent updates; rate limit rejects floods", async () => {
  const { reg, rootId } = await setup(), a = await admit(reg, rootId), p = new Uint8Array([1]);
  reg.policy.quotas.contributor!.ratePerMin = 3;
  await reg.check(await signMessage(a.id, 1, p), p);
  await reg.check(await signMessage(a.id, 2, p), p);
  expect(reg.revoke(a.nodeId, rootId).flagged).toBe(2);
  const b = await admit(reg, rootId);
  for (let i = 0; i < 3; i++) await reg.check(await signMessage(b.id, i, p), p);
  await expect(reg.check(await signMessage(b.id, 9, p), p)).rejects.toThrow("rate limit");
});

test("audit log: tamper, deletion and truncation are detected; state survives a reload", async () => {
  const { reg, rootId } = await setup();
  await admit(reg, rootId);
  const log = JSON.parse(JSON.stringify(reg.audit.entries)), head = reg.audit.head;
  expect(verifyAudit(log, head).ok).toBe(true);
  const edited = structuredClone(log); edited[1].data.role = "root";
  expect(verifyAudit(edited).reason).toBe("entry was modified");
  expect(verifyAudit([log[0], ...log.slice(2)]).reason).toBe("chain broken");
  expect(verifyAudit(log.slice(0, -1), head).reason).toContain("truncated");
  const again = new Registry(JSON.parse(JSON.stringify(reg.toJSON())));
  expect(again.nodes.size).toBe(2);
  expect(verifyAudit(again.audit.entries).ok).toBe(true);
});

const job: JobConfig = {
  model: { vocab: 256, ctx: 16, dim: 16, heads: 2, layers: 1 }, seed: 1, lr: 5e-3, steps: 6, batch: 2,
  sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) }],
  mixture: { id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] },
};

test("a guarded coordinator accepts signed workers and rejects unsigned/revoked ones, over HTTP and WebSocket", async () => {
  for (const kind of ["http", "ws"] as const) {
    const { reg, rootId } = await setup(), a = await admit(reg, rootId), b = await admit(reg, rootId);
    const c = new Coordinator({ ...job, steps: 4 }, sync()), g = guardNode(c, reg), server = kind === "http" ? serveHttp(g) : serveWs(g);
    const url = kind === "http" ? `http://localhost:${server.port}` : `ws://localhost:${server.port}/ws`;
    await Promise.all([runWorker(signedLink(connect(url), a.id)), runWorker(signedLink(connect(url), b.id))]);
    expect(c.step).toBe(4);
    server.stop(true);
    const c2 = new Coordinator({ ...job, steps: 4 }, sync()), s2 = kind === "http" ? serveHttp(guardNode(c2, reg)) : serveWs(guardNode(c2, reg)), u2 = kind === "http" ? `http://localhost:${s2.port}` : `ws://localhost:${s2.port}/ws`;
    await expect(runWorker(connect(u2))).rejects.toThrow(); // unsigned
    reg.revoke(a.nodeId, rootId);
    await expect(runWorker(signedLink(connect(u2), a.id))).rejects.toThrow(); // revoked
    expect(c2.step).toBe(0); // nothing they sent reached the model
    s2.stop(true);
    expect(reg.audit.entries.some((e) => e.type === "rejected" && e.data.reason === "unsigned push")).toBe(true);
  }
});
