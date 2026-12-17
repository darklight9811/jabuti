import { expect, test } from "bun:test";
import { acceptTerms, allowedNow, defaultLimits, diagnosticsBundle, Flow, funnel, leavePlan, recommend, STEPS, T, t, validAcceptance, type Hardware, type Net } from "./index.ts";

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

test("terms: re-required when the version changes", () => {
  const a = acceptTerms(consents);
  expect(validAcceptance(a)).toBe(true);
  expect(validAcceptance(a, "2027-new-terms")).toBe(false);
  expect(validAcceptance(undefined)).toBe(false);
});

test("flow: welcome -> terms -> check -> limits -> data -> join -> first task", () => {
  const flow = new Flow("pt");
  expect(flow.text()).toContain("Bem-vindo");
  flow.chooseMode("contributor");
  expect(() => flow.check(gpu, home)).toThrow('finish "terms" first');
  flow.terms(acceptTerms(consents));
  expect(flow.check(gpu, strict).relayNeeded).toBe(true); // symmetric NAT variant: relay path
  flow.limits({ cpuPct: 40 });
  flow.skipData(); expect(flow.shared()).toEqual([]); // declined data contribution
  flow.join("contributor", "coordinator");
  flow.firstContribution({ ok: true, samples: 128 });
  expect(flow.s.step).toBe("done"); expect(flow.text()).toContain("Pronto");
});

test("variants: weak hardware becomes receiver-only, declined terms cannot join, per-source consent", () => {
  const f = new Flow("en"); f.chooseMode("contributor");
  f.terms(acceptTerms(consents));
  f.check(weak, home); expect(f.s.mode).toBe("receiver"); // never over-promise
  const f2 = new Flow("en"); f2.chooseMode("contributor");
  expect(() => f2.terms(acceptTerms({ compute: false, data: false, publicCredit: false, relay: false }))).toThrow("cannot join");
  expect(f2.s.declined).toBe(true); expect(() => f2.check(gpu, home)).toThrow();
  const f3 = new Flow("en"); f3.chooseMode("contributor"); f3.terms(acceptTerms({ ...consents, data: true })); f3.check(gpu, home); f3.limits({});
  f3.addSource("diary", undefined, 4);
  expect(() => f3.confirmSource("diary")).toThrow("licence"); // licence first
  f3.s.sources[0]!.license = "CC-BY-4.0"; expect(f3.shared()).toEqual([]); f3.confirmSource("diary"); expect(f3.shared()).toEqual(["diary"]);
});

test("leave-and-delete, funnel and redacted diagnostics", () => {
  expect(leavePlan({ deleteData: true, node: "N" }).map((x) => x.do).join("|")).toContain("data-deletion request");
  expect(leavePlan({ deleteData: false, node: "N" }).length).toBe(1);
  const f = funnel([{ id: "a", stage: "invited" }, { id: "b", stage: "invited" }, { id: "a", stage: "installed" }, { id: "a", stage: "joined" }, { id: "b", stage: "invited", failure: "symmetric NAT" }, { id: "b", stage: "invited", failure: "symmetric NAT" }]);
  expect(f.stages.find((s) => s.stage === "invited")!.n).toBe(2); expect(f.stages.find((s) => s.stage === "joined")!.n).toBe(1);
  expect(f.reasons[0]).toEqual({ reason: "symmetric NAT", n: 2 });
  const d = diagnosticsBundle({ os: "win", privateKey: "SECRET", nested: { token: "T", ip: "1.2.3.4", cpu: 8 }, nat: "cgnat" });
  expect(JSON.stringify(d)).not.toContain("SECRET"); expect(JSON.stringify(d)).not.toContain("1.2.3.4"); expect(d.nested.cpu).toBe(8);
});
