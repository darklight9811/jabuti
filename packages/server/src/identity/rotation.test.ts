import { expect, test } from "bun:test";
import { newIdentity, sign } from "../governance/index.ts";
import { answerChallenge, nodeIdOf, Quorum, Registry, signEmergency, signMessage, signRecoveryRegistration, signRotation, signVote } from "./index.ts";

const mk = async (roots = 1) => {
  let t = Date.now();
  const clock = { now: () => t, advance: (ms: number) => (t += ms) }, reg = new Registry(undefined, { now: clock.now }), ids = [await newIdentity()];
  reg.bootstrap(ids[0]!.publicKey);
  const admit = async (role: string, sponsor = nodeIdOf(ids[0]!.publicKey)) => { const id = await newIdentity(), tok = reg.invite(sponsor, role === "root" ? "contributor" : role); await reg.join(tok, id.publicKey, await sign(id, `jabuti-join|${tok}`)); return { id, node: nodeIdOf(id.publicKey) }; };
  const extra = [];
  for (let i = 1; i < roots; i++) { const r = await admit("contributor"); reg.node(r.node)!.role = "root"; extra.push(r); }
  const q = new Quorum(reg, clock.now);
  return { reg, q, clock, root: ids[0]!, rootId: nodeIdOf(ids[0]!.publicKey), extra, admit };
};

test("rotation: new key works, old key rejected for new signatures, past signatures still verify, replay and reuse refused", async () => {
  const { reg, root, rootId, clock } = await mk(), p = new Uint8Array([1]);
  const past = await signMessage(root, 1, p), pastAt = Date.now();
  await reg.check(past, p);
  clock.advance(1000);
  const next = await newIdentity(), rec = await signRotation(root, next, rootId, clock.now());
  await reg.rotate(rec);
  expect(reg.node(rootId)!.id).toBe(rootId); // id is stable: it is the hash of the first key
  await expect(reg.check(await signMessage(root, 2, p, rootId), p)).rejects.toThrow("bad signature"); // old key, new message
  expect((await reg.check(await signMessage(next, 2, p, rootId), p)).id).toBe(rootId);
  expect(await reg.verifyPast(rootId, `${past.node}|${past.step}|${past.hash}|${past.nonce}|${past.ts}`, past.sig, pastAt)).toBe(true); // history stays checkable
  await expect(reg.rotate(rec)).rejects.toThrow("replayed");
  clock.advance(1000);
  await expect(reg.rotate(await signRotation(next, root, rootId, clock.now()))).rejects.toThrow("already used"); // cannot roll back to an old key
  const n = reg.challenge();
  await expect(reg.login(rootId, n, await answerChallenge(root, n, rootId))).rejects.toThrow("bad login");
  const n2 = reg.challenge();
  await reg.login(rootId, n2, await answerChallenge(next, n2, rootId));
  const stranger = await newIdentity(), third = await newIdentity();
  await expect(reg.rotate(await signRotation(stranger, third, rootId, clock.now() + 1))).rejects.toThrow("not signed by the current key");
});

test("emergency revocation by the recovery key; the suspect window is flagged, later messages rejected", async () => {
  const { reg, root, rootId, admit, clock } = await mk(), a = await admit("contributor"), recovery = await newIdentity(), p = new Uint8Array([1]);
  await reg.setRecovery(a.node, recovery.publicKey, await signRecoveryRegistration(a.id, a.node, recovery.publicKey));
  await reg.check(await signMessage(a.id, 1, p), p);
  clock.advance(5000);
  await reg.check(await signMessage(a.id, 2, p), p);
  await expect(reg.emergencyRevoke(a.node, clock.now() - 6000, await sign(await newIdentity(), "x"))).rejects.toThrow("bad recovery");
  const r = await reg.emergencyRevoke(a.node, clock.now() - 6000, await signEmergency(recovery, a.node, clock.now() - 6000));
  expect(r.flagged).toBe(2);
  await expect(reg.check(await signMessage(a.id, 3, p), p)).rejects.toThrow("revoked");
  const b = await admit("contributor");
  await expect(reg.emergencyRevoke(b.node, 0, await signEmergency(recovery, b.node, 0))).rejects.toThrow("no recovery key");
  void root; void rootId;
});

test("quorum: k-1 signatures fail, k pass, duplicates and non-roots ignored, expiry, rejection", async () => {
  const { reg, q, clock, root, rootId, extra, admit } = await mk(3), [r2, r3] = extra as [typeof extra[0], typeof extra[0]];
  (reg.policy as any).quorum = { k: 2, expiresMs: 60_000, recoveryDelayMs: 1000 };
  expect(q.isCritical("checkpoint.publish")).toBe(true);
  const p = q.propose(rootId, "checkpoint.publish", { ref: "abc" });
  await q.vote(p.id, rootId, true, await signVote(root, p));
  expect(q.get(p.id).status).toBe("pending"); // k-1
  await expect(q.vote(p.id, rootId, true, await signVote(root, p))).rejects.toThrow("already voted");
  const contributor = await admit("contributor");
  await expect(q.vote(p.id, contributor.node, true, await signVote(contributor.id, p))).rejects.toThrow("only active roots");
  await expect(q.vote(p.id, r2.node, true, await signVote(r3.id, p))).rejects.toThrow("bad vote signature"); // someone else's signature
  expect(q.approvedFor("checkpoint.publish", { ref: "abc" })).toBe(false);
  await q.vote(p.id, r2.node, true, await signVote(r2.id, p));
  expect(q.get(p.id).status).toBe("applied");
  expect(q.approvedFor("checkpoint.publish", { ref: "abc" })).toBe(true);
  expect(q.approvedFor("checkpoint.publish", { ref: "other" })).toBe(false);
  await expect(q.vote(p.id, r3.node, true, await signVote(r3.id, p))).rejects.toThrow("applied");
  const late = q.propose(rootId, "release.approve", { v: 1 });
  clock.advance(61_000);
  expect(q.get(late.id).status).toBe("expired");
  await expect(q.vote(late.id, rootId, true, await signVote(root, late))).rejects.toThrow("expired");
  const bad = q.propose(rootId, "release.approve", { v: 2 });
  await q.vote(bad.id, r2.node, false, await signVote(r2.id, bad, false));
  await q.vote(bad.id, r3.node, false, await signVote(r3.id, bad, false));
  expect(q.get(bad.id).status).toBe("rejected"); // 2 of 3 refused: 2 approvals are no longer reachable
  expect(() => q.propose(contributor.node, "release.approve")).toThrow("only a root");
});

test("root set changes: add, remove, quorum change are critical; removing below k is refused; lost quorum recovers through the time lock", async () => {
  const { reg, q, clock, root, rootId, extra, admit } = await mk(3);
  (reg.policy as any).quorum = { k: 2, expiresMs: 600_000, recoveryDelayMs: 10_000 };
  const [r2, r3] = extra as [typeof extra[0], typeof extra[0]], vote2 = async (p: any, who: any[]) => { for (const w of who) await q.vote(p.id, w.node ?? rootId, true, await signVote(w.id ?? root, p)); };
  const c = await admit("contributor"), add = q.propose(rootId, "root.add", { node: c.node });
  await vote2(add, [{ id: root, node: rootId }, r2]);
  expect(reg.node(c.node)!.role).toBe("root");
  expect(reg.roots().length).toBe(4);
  const rm = q.propose(rootId, "root.remove", { node: c.node });
  await vote2(rm, [{ id: root, node: rootId }, r2]);
  expect(reg.node(c.node)!.role).toBe("contributor");
  const qs = q.propose(rootId, "quorum.set", { k: 9 });
  await expect(vote2(qs, [{ id: root, node: rootId }, r2])).rejects.toThrow("k must be"); // cannot exceed the roots that exist
  expect((reg.policy as any).quorum.k).toBe(2); // the refused change left it alone
  const raise = q.propose(rootId, "quorum.set", { k: 3 });
  await vote2(raise, [{ id: root, node: rootId }, r2]);
  expect((reg.policy as any).quorum.k).toBe(3); // changing the quorum itself needed the current quorum
  // lose two of three roots: 1 root < k=3
  reg.revoke(r2.node, rootId); reg.revoke(r3.node, rootId);
  expect(() => q.propose(rootId, "root.remove", { node: rootId })).not.toThrow();
  const rec = q.propose(rootId, "root.recover", { node: c.node });
  await q.vote(rec.id, rootId, true, await signVote(root, rec)); // all remaining roots agree, but the time lock has not passed
  expect(q.get(rec.id).status).toBe("pending");
  clock.advance(10_001);
  expect(q.retry(rec.id).status).toBe("applied");
  expect(reg.node(c.node)!.role).toBe("root");
  expect(reg.roots().length).toBe(2); // still below k=3: recovery stays available until the quorum is restored
});

test("scenario: a compromised root key is revoked by quorum; its later updates and votes are rejected", async () => {
  const { reg, q, root, rootId, extra } = await mk(3), [r2, r3] = extra as [typeof extra[0], typeof extra[0]], p = new Uint8Array([1]);
  (reg.policy as any).quorum = { k: 2, expiresMs: 600_000, recoveryDelayMs: 1000 };
  const attacker = r3.id; // the attacker holds r3's key
  await reg.check(await signMessage(attacker, 1, p), p); // works until revoked
  const rev = q.propose(rootId, "root.revoke", { node: r3.node });
  await q.vote(rev.id, rootId, true, await signVote(root, rev));
  await q.vote(rev.id, r2.node, true, await signVote(r2.id, rev));
  expect(reg.node(r3.node)!.revoked).toBeTruthy();
  await expect(reg.check(await signMessage(attacker, 2, p), p)).rejects.toThrow("revoked"); // later updates rejected
  const ck = q.propose(rootId, "checkpoint.publish", { ref: "evil" });
  await expect(q.vote(ck.id, r3.node, true, await signVote(attacker, ck))).rejects.toThrow("only active roots"); // and it cannot approve checkpoints
  expect(q.approvedFor("checkpoint.publish", { ref: "evil" })).toBe(false);
  expect(reg.audit.entries.some((e) => e.type === "revoke" && String(e.data.why).startsWith("quorum"))).toBe(true);
});
