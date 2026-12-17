import { expect, test } from "bun:test";
import { newIdentity, sign } from "../governance/index.ts";
import { Coordinator, serveHttp, connect, runWorker, sync, type JobConfig } from "../distributed/index.ts";
import { can, guardNode, nodeIdOf, Registry, signedLink, type Action, type Actor } from "./index.ts";

const actor = (role: string, o: Partial<Actor> = {}): Actor => ({ id: "x", role, ...o });
const ACTIONS: Action[] = ["job.create", "mixture.edit", "checkpoint.publish", "node.revoke", "node.reparent", "policy.set", "network.view.all", "network.view.branch", "update.push", "data.contribute", "aggregate", "invite.receiver", "invite.contributor", "invite.root", "checkpoint.pull", "inference.run", "metrics.report", "metrics.read"];

test("permission matrix: each role x action, deny by default, escalation attempts denied", () => {
  const allowed = (role: string) => ACTIONS.filter((a) => can(actor(role), a, undefined, a.startsWith("invite.") ? { grantRole: a.slice(7) } : {}));
  expect(allowed("receiver")).toEqual(["checkpoint.pull", "inference.run", "metrics.report"]);
  expect(allowed("contributor")).toEqual(["network.view.branch", "update.push", "data.contribute", "aggregate", "invite.receiver", "checkpoint.pull", "inference.run", "metrics.report", "metrics.read"]);
  expect(allowed("root")).toEqual(ACTIONS.filter((a) => a !== "invite.root")); // everything except granting its own level
  expect(can(actor("root"), "invite.root", undefined, { grantRole: "root" })).toBe(false); // cannot grant its own level
  expect(can(actor("root"), "invite.contributor", undefined, { grantRole: "contributor" })).toBe(true);
  expect(can(actor("contributor"), "invite.contributor", undefined, { grantRole: "contributor" })).toBe(false); // policy off by default, and not strictly below
  expect(can(actor("contributor"), "invite.root", undefined, { grantRole: "root" })).toBe(false);
  expect(can(actor("receiver"), "update.push")).toBe(false);
  expect(can(actor("contributor"), "checkpoint.publish")).toBe(false);
  expect(can(actor("stranger"), "checkpoint.pull")).toBe(false);
  expect(can(undefined, "checkpoint.pull")).toBe(false);
  expect(can(actor("root", { revoked: 1 }), "checkpoint.pull")).toBe(false);
  expect(can(actor("contributor", { frozen: true }), "update.push")).toBe(false); // frozen: read only
  expect(can(actor("contributor", { frozen: true }), "checkpoint.pull")).toBe(true);
  expect(can(actor("contributor"), "network.view.branch", undefined, { target: "n", inBranch: false })).toBe(false);
});

const setup = async () => {
  const root = await newIdentity(), reg = new Registry();
  reg.bootstrap(root.publicKey);
  const rootId = nodeIdOf(root.publicKey);
  const admit = async (sponsor: string, role: string) => { const id = await newIdentity(), t = reg.invite(sponsor, role); await reg.join(t, id.publicKey, await sign(id, `jabuti-join|${t}`)); return { id, nodeId: nodeIdOf(id.publicKey) }; };
  return { reg, root, rootId, admit };
};

test("grants: contributor cannot invite a root or contributor (unless policy allows, then only below itself), receivers cannot invite", async () => {
  const { reg, rootId, admit } = await setup(), c = await admit(rootId, "contributor");
  expect(() => reg.invite(c.nodeId, "root")).toThrow("may not grant");
  expect(() => reg.invite(c.nodeId, "contributor")).toThrow("may not grant");
  reg.invite(c.nodeId, "receiver");
  reg.policy.contributorsMaySponsor = true;
  expect(() => reg.invite(c.nodeId, "contributor")).toThrow("may not grant"); // still not strictly below its own level
  const r = await admit(c.nodeId, "receiver");
  expect(() => reg.invite(r.nodeId, "receiver")).toThrow("may not grant");
});

test("topology: tree, depth and child limits, cycles refused, revoked parent's children re-parented or frozen", async () => {
  const { reg, rootId, admit } = await setup();
  reg.policy.contributorsMaySponsor = true;
  const a = await admit(rootId, "contributor"), r1 = await admit(a.nodeId, "receiver"), r2 = await admit(a.nodeId, "receiver");
  expect(reg.node(r1.nodeId)!.parent).toBe(a.nodeId);
  expect(reg.inBranch(a.nodeId, r1.nodeId)).toBe(true);
  expect(reg.inBranch(r1.nodeId, a.nodeId)).toBe(false);
  const b = await admit(rootId, "contributor");
  expect(() => reg.reparent(a.nodeId, a.nodeId, rootId)).toThrow("cycle");
  expect(() => reg.reparent(b.nodeId, r1.nodeId, rootId)).toThrow("root or contributor"); // receivers are leaves
  reg.reparent(r2.nodeId, b.nodeId, rootId);
  expect(reg.children(b.nodeId).map((n) => n.id)).toEqual([r2.nodeId]);
  reg.revoke(a.nodeId, rootId); // policy: reparent to a's parent (root)
  expect(reg.node(r1.nodeId)!.parent).toBe(rootId);
  expect(reg.node(r1.nodeId)!.frozen).toBeFalsy();
  reg.policy.onRevoke = "freeze";
  reg.revoke(b.nodeId, rootId);
  expect(reg.node(r2.nodeId)!.frozen).toBe(true);
  reg.reparent(r2.nodeId, rootId, rootId);
  expect(reg.node(r2.nodeId)!.frozen).toBe(false);
  reg.policy.quotas.contributor!.maxChildren = 1;
  const c = await admit(rootId, "contributor");
  reg.invite(c.nodeId, "receiver");
  expect(() => reg.invite(c.nodeId, "receiver")).toThrow("child limit");
  reg.policy.contributorsMaySponsor = true; reg.policy.maxDepth = 1;
  reg.policy.quotas.root!.maxChildren = 1000;
  const d = await admit(rootId, "contributor");
  expect(() => reg.invite(d.nodeId, "receiver")).not.toThrow(); // receivers do not count toward depth
});

const job: JobConfig = {
  model: { vocab: 256, ctx: 16, dim: 16, heads: 2, layers: 1 }, seed: 1, lr: 5e-3, steps: 3, batch: 2,
  sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) }],
  mixture: { id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] },
};

test("a receiver, a frozen contributor and an oversized update cannot push; a contributor can", async () => {
  const { reg, rootId, admit } = await setup(), rec = await admit(rootId, "receiver"), con = await admit(rootId, "contributor");
  const mk = () => { const c = new Coordinator(job, sync()), s = serveHttp(guardNode(c, reg)); return { c, s, url: `http://localhost:${s.port}` }; };
  let t = mk();
  await expect(runWorker(signedLink(connect(t.url), rec.id))).rejects.toThrow("may not push");
  expect(t.c.step).toBe(0); t.s.stop(true);
  t = mk();
  reg.node(con.nodeId)!.frozen = true;
  await expect(runWorker(signedLink(connect(t.url), con.id))).rejects.toThrow("frozen");
  t.s.stop(true);
  reg.node(con.nodeId)!.frozen = false;
  reg.policy.quotas.contributor!.maxUpdateBytes = 10;
  t = mk();
  await expect(runWorker(signedLink(connect(t.url), con.id))).rejects.toThrow("quota");
  t.s.stop(true);
  reg.policy.quotas.contributor!.maxUpdateBytes = 2 ** 28;
  t = mk();
  await runWorker(signedLink(connect(t.url), con.id));
  expect(t.c.step).toBe(3);
  t.s.stop(true);
});

import { signMessage } from "./index.ts";

test("scenario: three-level tree, a malicious contributor tries to escalate and is contained", async () => {
  const { reg, rootId, admit } = await setup();
  reg.policy.contributorsMaySponsor = true;
  const mal = await admit(rootId, "contributor"), good = await admit(rootId, "contributor"), leaf = await admit(mal.nodeId, "receiver"), leaf2 = await admit(good.nodeId, "receiver");
  expect(reg.depth(leaf.nodeId)).toBe(2);
  const attempts = [() => reg.invite(mal.nodeId, "root"), () => reg.invite(mal.nodeId, "contributor"), () => reg.invite(leaf.nodeId, "receiver"), () => reg.reparent(good.nodeId, mal.nodeId, mal.nodeId)];
  // the registry itself does not authorise reparent (the API does); the permission function is what blocks it
  expect(can(reg.node(mal.nodeId), "node.reparent", reg.policy)).toBe(false);
  expect(can(reg.node(mal.nodeId), "node.revoke", reg.policy)).toBe(false);
  expect(can(reg.node(mal.nodeId), "checkpoint.publish", reg.policy)).toBe(false);
  for (const f of attempts.slice(0, 3)) expect(f).toThrow();
  const before = reg.audit.entries.filter((e) => e.type === "rejected").length;
  expect(before).toBeGreaterThanOrEqual(3);
  reg.revoke(mal.nodeId, rootId); // root contains it
  expect(reg.node(leaf.nodeId)!.parent).toBe(rootId); // its subtree survives
  const p = new Uint8Array([1]);
  await expect(reg.check(await signMessage(mal.id, 1, p), p)).rejects.toThrow("revoked");
  expect(reg.children(good.nodeId).map((n) => n.id)).toEqual([leaf2.nodeId]); // other branch untouched
  expect(reg.inBranch(good.nodeId, leaf.nodeId)).toBe(false); // branches stay separate
});
