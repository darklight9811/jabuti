import { expect, test } from "bun:test";
import { newIdentity } from "../governance/index.ts";
import { AuditLog, nodeIdOf, verifyAudit } from "../identity/index.ts";
import { checkLicences, DataRights, Proposals, releaseBlockers, resolveVersion, signYank, transparencyReport, verifyYank, type ReleaseRecord } from "./index.ts";

const roots = async (n: number) => { const ids = await Promise.all(Array.from({ length: n }, () => newIdentity())); return ids.map((id) => ({ id, node: nodeIdOf(id.publicKey) })); };

test("proposals: thresholds by kind, recusal, signed votes, early rejection, expiry, audit trail", async () => {
  const R = await roots(6), keys = Object.fromEntries(R.map((r) => [r.node, r.id.publicKey]));
  let t = 0; const log = new AuditLog(), p = new Proposals(log, () => keys, () => t);
  const vote = async (id: string, i: number, yes: boolean) => p.vote(id, R[i]!.node, yes, await Proposals.sign(R[i]!.id, id, yes));
  const a = p.propose(R[0]!.node, "model", "adopt tokenizer v2", "…");
  for (let i = 0; i < 3; i++) await vote(a.id, i, true);
  expect(p.items.get(a.id)!.status).toBe("open"); // 3 of 6 is not a majority
  expect((await vote(a.id, 3, true)).status).toBe("accepted");
  const c = p.propose(R[0]!.node, "charter", "amend charter", "…");
  for (let i = 0; i < 4; i++) await vote(c.id, i, true);
  expect(p.items.get(c.id)!.status).toBe("open"); // 4/6 < 3/4
  expect((await vote(c.id, 4, true)).status).toBe("accepted"); // 5/6
  const l = p.propose(R[1]!.node, "licence", "change licence", "…", { conflicts: [R[5]!.node] }); // R5 recused: 5 eligible, needs 4
  await expect(vote(l.id, 5, true)).rejects.toThrow("recused");
  await expect(p.vote(l.id, R[0]!.node, true, await Proposals.sign(R[0]!.id, l.id, false))).rejects.toThrow("bad vote signature"); // signed for the opposite vote
  await vote(l.id, 0, false); const s = await vote(l.id, 1, false);
  expect(s.status).toBe("rejected"); // 2 no of 5: 4 yes can no longer be reached
  expect(() => p.propose("nobody", "other", "x", "y")).toThrow("only maintainers");
  const e = p.propose(R[0]!.node, "other", "late", "…", { days: 1 }); t += 2 * 86_400_000;
  expect(() => p.get(e.id)).toThrow("expired");
  expect(verifyAudit(log.entries).ok).toBe(true);
  expect(log.entries.filter((x) => x.type === "rfc-vote").length).toBeGreaterThan(8);
});

test("licence compatibility flags a known conflict fixture", () => {
  const r = checkLicences([{ id: "wiki", license: "CC-BY-4.0" }, { id: "news-nc", license: "CC-BY-NC-4.0" }, { id: "scraped" }, { id: "llama-base", license: "llama3-community", kind: "base" }, { id: "gpl-code", license: "GPL-3.0" }], { license: "Apache-2.0", commercialUse: true });
  expect(r.ok).toBe(false);
  const by = Object.fromEntries(r.findings.map((f) => [f.source, f.level]));
  expect(by).toEqual({ wiki: "ok", "news-nc": "block", scraped: "block", "llama-base": "warn", "gpl-code": "warn" });
  expect(checkLicences([{ id: "wiki", license: "CC-BY-4.0" }, { id: "news-nc", license: "CC-BY-NC-4.0" }], { license: "CC-BY-NC-4.0", commercialUse: false }).ok).toBe(true);
});

test("release gate: stable needs every gate, quorum approvals, card without gaps and licence check; yank propagates to receivers", async () => {
  const rel: ReleaseRecord = { ref: "r1", type: "stable", version: "1.0.0", gatesPassed: ["evals", "safety"], approvals: ["a"], licences: { ok: true } };
  const b = releaseBlockers(rel, 2);
  expect(b).toEqual(expect.arrayContaining(["gate not passed: culture", "gate not passed: regression", "needs 2 root approvals, has 1", "model card missing"]));
  const ok = { ...rel, gatesPassed: ["evals", "safety", "culture", "regression"], approvals: ["a", "b"], card: { gaps: [] } };
  expect(releaseBlockers(ok, 2)).toEqual([]);
  expect(releaseBlockers({ ...ok, card: { gaps: ["safety"] } }, 2)[0]).toContain("model card has gaps");
  expect(releaseBlockers({ ...rel, type: "nightly", gatesPassed: [], approvals: [] }, 2)).toEqual([]); // labelled experimental, no promises
  expect(releaseBlockers({ ...rel, type: "emergency", approvals: [] }, 2)[0]).toContain("emergency");
  const root = await newIdentity(), n = await signYank(root, "r2", "poisoned data", true, 5);
  expect(await verifyYank(n, [root.publicKey])).toBe(true);
  expect(await verifyYank({ ...n, reason: "nothing" }, [root.publicKey])).toBe(false);
  expect(await verifyYank(n, ["someone-else"])).toBe(false);
  const pub = [{ ref: "r1", at: 1 }, { ref: "r2", at: 2 }];
  expect(resolveVersion(pub, new Set(["r2"]))!.ref).toBe("r1"); // receivers fall back
  expect(resolveVersion(pub, new Set())!.ref).toBe("r2");
});

test("deletion request marks affected mixtures and checkpoints; SLA, hashed subject, transparency report", () => {
  let t = 0; const log = new AuditLog(), dr = new DataRights(log, () => t);
  const req = dr.receive("delete", "maria@example.com", [{ source: "forum-dump" }]);
  expect(JSON.stringify(dr.items)).not.toContain("maria"); // the queue keeps no personal identifier
  dr.assess(req.id, { "ptbr-main": ["wiki", "forum-dump"], "code-only": ["stack"] }, [{ ref: "ck1", mixture: "ptbr-main" }, { ref: "ad1", mixture: "ptbr-main", adapter: true }, { ref: "ck2", mixture: "code-only" }]);
  expect(req.affected!.mixtures).toEqual(["ptbr-main"]);
  expect(req.affected!.checkpoints.map((c) => c.ref)).toEqual(["ck1", "ad1"]);
  expect(req.affected!.checkpoints[1]!.action).toContain("adapter");
  expect(req.affected!.checkpoints[0]!.action).toContain("limitation");
  t += 16 * 86_400_000;
  expect(dr.overdue().length).toBe(1);
  dr.close(req.id, "done", "retrained");
  expect(dr.overdue().length).toBe(0);
  const rep = transparencyReport(log, dr);
  expect(rep.rights).toEqual({ "delete:done": 1 });
  expect(verifyAudit(log.entries).ok).toBe(true);
});
