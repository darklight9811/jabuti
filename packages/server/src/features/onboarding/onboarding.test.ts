import { expect, test } from "bun:test";
import { allowedNow, defaultLimits, recommend, STEPS, T, t, type Hardware, type Net } from "./index.ts";

const gpu: Hardware = { cpuCores: 8, ramGB: 32, diskGB: 500, gpu: { vramGB: 12, webgpu: true }, backend: "webgpu", benchMs: 300 };
const weak: Hardware = { cpuCores: 2, ramGB: 1, diskGB: 20, backend: "cpu", benchMs: 4000 };
const home: Net = { nat: "port-restricted", downMbps: 100, upMbps: 20 },
  strict: Net = { nat: "symmetric", downMbps: 50, upMbps: 10 };

test("every step has text in both languages; no untranslated strings", () => {
  for (const s of STEPS) {
    expect(T[s]?.en?.length).toBeGreaterThan(10);
    expect(T[s]?.pt?.length).toBeGreaterThan(10);
    expect(T[s]!.pt).not.toBe(T[s]!.en);
  }
  for (const [k, v] of Object.entries(T)) expect(v.en && v.pt).toBeTruthy();
  expect(t("nope", "pt")).toBe("?nope");
});

test("recommendation never over-promises; symmetric NAT needs a relay; relay-capable only with open NAT and uplink", () => {
  expect(recommend(gpu, home).mode).toBe("full");
  expect(recommend(weak, home)).toMatchObject({ mode: "receiver", role: "receiver" });
  expect(recommend({ ...gpu, ramGB: 1 }, home).mode).toBe("receiver");
  expect(recommend(gpu, { ...home, upMbps: 0.5 }).mode).toBe("receiver");
  const s = recommend(gpu, strict);
  expect(s.relayNeeded).toBe(true);
  expect(s.notes).toContain("rec.relay");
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
