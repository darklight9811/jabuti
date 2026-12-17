import { expect, test } from "bun:test";
import type { JobConfig } from "../distributed/index.ts";
import { newIdentity, sign } from "../governance/index.ts";
import { nodeIdOf, Registry } from "../identity/index.ts";
import { signJob } from "../root/index.ts";
import { acceptTerms, allowedNow, defaultLimits, diagnosticsBundle, Flow, funnel, leavePlan, recommend, STEPS, T, t, validAcceptance, type Hardware, type Net } from "./index.ts";

const job: JobConfig = { model: { vocab: 256, ctx: 16, dim: 16, heads: 2, layers: 1 }, seed: 1, lr: 5e-3, steps: 4, batch: 2, sources: [{ id: "t", kind: "inline", modality: "text", text: "abc ".repeat(40) }], mixture: { id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] } };
const gpu: Hardware = { cpuCores: 8, ramGB: 32, diskGB: 500, gpu: { vramGB: 12, webgpu: true }, backend: "webgpu", benchMs: 300 };
const weak: Hardware = { cpuCores: 2, ramGB: 1, diskGB: 20, backend: "cpu", benchMs: 4000 };
const home: Net = { nat: "port-restricted", downMbps: 100, upMbps: 20 }, strict: Net = { nat: "symmetric", downMbps: 50, upMbps: 10 };
const consents = { compute: true, data: false, publicCredit: true, relay: false };

test("every step has text in both languages; no untranslated strings", () => {
  for (const s of STEPS) { expect(T[s]?.en?.length).toBeGreaterThan(10); expect(T[s]?.pt?.length).toBeGreaterThan(10); expect(T[s]!.pt).not.toBe(T[s]!.en); }
  for (const [k, v] of Object.entries(T)) expect(v.en && v.pt).toBeTruthy();
  expect(t("nope", "pt")).toBe("?nope");
});

test("recommendation never over-promises; symmetric NAT needs a relay; relay-capable only with open NAT and uplink", () => {
  expect(recommend(gpu, home).mode).toBe("full");
  expect(recommend(weak, home)).toMatchObject({ mode: "receiver", role: "receiver" });
  expect(recommend({ ...gpu, ramGB: 1 }, home).mode).toBe("receiver");
  expect(recommend(gpu, { ...home, upMbps: 0.5 }).mode).toBe("receiver");
  const s = recommend(gpu, strict); expect(s.relayNeeded).toBe(true); expect(s.notes).toContain("rec.relay");
  expect(recommend(gpu, { nat: "open", downMbps: 500, upMbps: 100 }).relayCapable).toBe(true);
  expect(recommend(gpu, home).relayCapable).toBe(false);
  expect(recommend({ cpuCores: 4, ramGB: 8, diskGB: 50, backend: "cpu", benchMs: 800 }, home).mode).toBe("adapter");
});

test("limits and schedule are enforced by the scheduler decision", () => {
  const ok = { hour: 14, onBattery: false, idle: true, usedGB: 1 };
  expect(allowedNow(defaultLimits, ok).ok).toBe(true);
  expect(allowedNow(defaultLimits, { ...ok, onBattery: true }).why).toBe("on battery");
  expect(allowedNow(defaultLimits, { ...ok, idle: false }).why).toBe("machine in use");
  expect(allowedNow({ ...defaultLimits, hours: [22, 6] }, { ...ok, hour: 23 }).ok).toBe(true); // overnight window
  expect(allowedNow({ ...defaultLimits, hours: [22, 6] }, ok).why).toBe("outside hours");
  expect(allowedNow(defaultLimits, { ...ok, usedGB: 20 }).why).toBe("monthly data cap reached");
  expect(allowedNow({ ...defaultLimits, paused: true }, ok).why).toBe("paused");
});

test("terms: signed, bound to the node, re-required when the version changes", async () => {
  const id = await newIdentity(), a = await acceptTerms(id, "N", consents);
  expect(await validAcceptance(a, id.publicKey)).toBe(true);
  expect(await validAcceptance({ ...a, consents: { ...consents, data: true } }, id.publicKey)).toBe(false);
  expect(await validAcceptance(a, id.publicKey, "2027-new-terms")).toBe(false);
  expect(await validAcceptance(undefined, id.publicKey)).toBe(false);
});

test("end to end in the simulator: invite -> flow -> node in the tree with the right role -> first verified task", async () => {
  const root = await newIdentity(), reg = new Registry(); reg.bootstrap(root.publicKey);
  const rootId = nodeIdOf(root.publicKey), me = await newIdentity(), tok = reg.invite(rootId, "contributor"), flow = new Flow("pt");
  expect(flow.text()).toContain("Bem-vindo");
  flow.chooseMode("contributor");
  const node = nodeIdOf(me.publicKey); flow.identity(node);
  expect(() => flow.check(gpu, home)).toThrow('finish "terms" first');
  await flow.terms(await acceptTerms(me, node, consents), me.publicKey);
  expect(flow.check(gpu, strict).relayNeeded).toBe(true); // symmetric NAT variant: relay path
  flow.limits({ cpuPct: 40 });
  flow.skipData(); expect(flow.shared()).toEqual([]); // declined data contribution
  const bad = await signJob(await newIdentity(), job, 1); // signed by an unknown publisher
  await expect(flow.join(bad, [root.publicKey], "contributor", rootId)).rejects.toThrow(); // unsigned/untrusted job refused
  await reg.join(tok, me.publicKey, await sign(me, `jabuti-join|${tok}`));
  await flow.join(await signJob(root, job, 1), [root.publicKey], reg.node(node)!.role, rootId);
  expect(reg.node(node)).toMatchObject({ role: "contributor", sponsor: rootId });
  expect(reg.children(rootId).map((n) => n.id)).toContain(node); // appears in the tree
  flow.firstContribution({ ok: true, samples: 128 });
  expect(flow.s.step).toBe("done"); expect(flow.text()).toContain("Pronto");
});

test("variants: weak hardware becomes receiver-only, declined terms cannot join, revoked and expired invites, per-source consent", async () => {
  const me = await newIdentity(), f = new Flow("en"); f.chooseMode("contributor"); f.identity("N");
  await f.terms(await acceptTerms(me, "N", consents), me.publicKey);
  f.check(weak, home); expect(f.s.mode).toBe("receiver"); // never over-promise
  const f2 = new Flow("en"); f2.chooseMode("contributor"); f2.identity("N");
  await expect(f2.terms(await acceptTerms(me, "N", { compute: false, data: false, publicCredit: false, relay: false }), me.publicKey)).rejects.toThrow("cannot join");
  expect(f2.s.declined).toBe(true); expect(() => f2.check(gpu, home)).toThrow();
  let clock = 1_000; const root = await newIdentity(), reg = new Registry({}, { now: () => clock }); reg.bootstrap(root.publicKey);
  const rid = nodeIdOf(root.publicKey), short = reg.invite(rid, "receiver", { ttlMs: 1000 }), once = reg.invite(rid, "receiver", { uses: 1 }), a = await newIdentity(), b = await newIdentity();
  await reg.join(once, a.publicKey, await sign(a, `jabuti-join|${once}`));
  await expect(reg.join(once, b.publicKey, await sign(b, `jabuti-join|${once}`))).rejects.toThrow("already used"); // spent invite
  clock += 5_000;
  await expect(reg.join(short, b.publicKey, await sign(b, `jabuti-join|${short}`))).rejects.toThrow("expired"); // expired invite
  const f3 = new Flow("en"); f3.chooseMode("contributor"); f3.identity("N"); await f3.terms(await acceptTerms(me, "N", { ...consents, data: true }), me.publicKey); f3.check(gpu, home); f3.limits({});
  f3.addSource("diary", undefined, 4);
  expect(() => f3.confirmSource("diary")).toThrow("licence"); // licence first
  f3.s.sources[0]!.license = "CC-BY-4.0"; expect(f3.shared()).toEqual([]); f3.confirmSource("diary"); expect(f3.shared()).toEqual(["diary"]);
});

test("leave-and-delete, funnel and redacted diagnostics", () => {
  expect(leavePlan({ deleteKeys: true, deleteData: true, node: "N" }).map((x) => x.do).join("|")).toContain("data-deletion request");
  expect(leavePlan({ deleteKeys: false, deleteData: false, node: "N" }).length).toBe(3);
  const f = funnel([{ id: "a", stage: "invited" }, { id: "b", stage: "invited" }, { id: "a", stage: "installed" }, { id: "a", stage: "joined" }, { id: "b", stage: "invited", failure: "symmetric NAT" }, { id: "b", stage: "invited", failure: "symmetric NAT" }]);
  expect(f.stages.find((s) => s.stage === "invited")!.n).toBe(2); expect(f.stages.find((s) => s.stage === "joined")!.n).toBe(1);
  expect(f.reasons[0]).toEqual({ reason: "symmetric NAT", n: 2 });
  const d = diagnosticsBundle({ os: "win", privateKey: "SECRET", nested: { token: "T", ip: "1.2.3.4", cpu: 8 }, nat: "cgnat" });
  expect(JSON.stringify(d)).not.toContain("SECRET"); expect(JSON.stringify(d)).not.toContain("1.2.3.4"); expect(d.nested.cpu).toBe(8);
});
