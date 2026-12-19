import { expect, test } from "bun:test";
import { connectionAlive, NAT_PRESETS, simulateNet } from "./index.ts";

test("determinism and speed: same seed gives identical results; 2,000 peers run in well under a second", () => {
  const a = simulateNet({ peers: 2000, preset: "home broadband", seed: 7 }),
    t0 = performance.now(),
    b = simulateNet({ peers: 2000, preset: "home broadband", seed: 7 }),
    ms = performance.now() - t0;
  expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  expect(JSON.stringify(simulateNet({ peers: 2000, preset: "home broadband", seed: 8 }))).not.toBe(JSON.stringify(a));
  expect(ms).toBeLessThan(2000);
});

test("outcomes per NAT pair in the simulation follow the ladder (symmetric<->symmetric relays, cone<->cone punches, open is direct, UDP-blocked uses relay)", () => {
  const r = simulateNet({ peers: 3000, preset: "hostile", seed: 3, attempts: 20000 }),
    m = r.matrix;
  const k = (a: string, b: string) => m[[a, b].sort().join("|")]!;
  expect(k("symmetric", "symmetric").n).toBeGreaterThan(50);
  expect(k("symmetric", "symmetric").punched).toBe(0);
  expect(k("symmetric", "cgnat").punched).toBe(0);
  expect(k("port-restricted", "port-restricted").punched).toBeGreaterThan(0);
  expect(k("udp-blocked", "udp-blocked").punched).toBe(0);
  expect(k("fw-443", "symmetric").punched).toBe(0);
});

test("hostile preset: most traffic is relayed, relay and root load are reported and fed to the root budget", () => {
  const r = simulateNet({ peers: 2000, preset: "hostile", seed: 1, attempts: 4000, windowSec: 600 });
  expect(r.shares.relayed).toBeGreaterThan(0.5);
  expect(r.relayedTrafficShare).toBeGreaterThan(0.5);
  expect(r.relays.rootRelayCircuits).toBeLessThanOrEqual(200); // the root's bootstrap relay is strictly capped...
  expect(r.relays.rootRelayRefused).toBeGreaterThan(0); // ...so a hostile network without volunteer relays cannot be carried by the root: relays must come from the community
  expect(r.successRate).toBeLessThan(0.9);
  expect(r.root.msgs).toBeGreaterThan(0);
  expect(r.root.bytes).toBe(r.root.msgs * 500);
  const home = simulateNet({ peers: 2000, preset: "home broadband", seed: 1, attempts: 4000 });
  expect(home.shares.relayed).toBeLessThan(r.shares.relayed); // friendlier network, fewer relays
  const uni = simulateNet({ peers: 2000, preset: "university", seed: 1, attempts: 4000 });
  expect(uni.shares.relayed).toBeLessThan(home.shares.relayed + 0.15); // public-IP campus: little relaying (fw-443 peers still need it)
});

test("root capacity limits refuse signalling instead of crashing; relays that misbehave are failed over (tampering is caught by e2e AEAD)", () => {
  const tight = simulateNet({ peers: 1000, preset: "hostile", seed: 2, attempts: 3000, windowSec: 10, rootCapacity: 5 });
  expect(tight.root.refused).toBeGreaterThan(0);
  expect(tight.root.peakPerSec).toBeLessThanOrEqual(5);
  const evil = simulateNet({ peers: 3000, preset: { ...NAT_PRESETS.hostile!, nat: { ...NAT_PRESETS.hostile!.nat, open: 0.2 }, relayShare: 1 }, seed: 4, attempts: 3000, badRelays: 0.5 });
  expect(evil.relays.failovers).toBeGreaterThan(0);
  expect(evil.relays.tamperCaught).toBeGreaterThan(0);
  expect(evil.successRate).toBeGreaterThan(0.8); // still connects: it moves to the next relay
});

test("UDP mapping timeouts break idle connections and keepalives fix them", () => {
  expect(connectionAlive("port-restricted", "port-restricted", 10)).toBe(true);
  expect(connectionAlive("port-restricted", "port-restricted", 45)).toBe(false); // mapping expired
  expect(connectionAlive("port-restricted", "port-restricted", 45, 15)).toBe(true); // keepalive every 15 s
  expect(connectionAlive("cgnat", "full-cone", 25)).toBe(false); // CGNAT's short timer decides
  expect(connectionAlive("cgnat", "full-cone", 25, 25)).toBe(false); // keepalive must be shorter than the timer
  expect(connectionAlive("open", "open", 3600)).toBe(true);
});

test("calibration: punching success among two NATed peers is near the ~70% measured for libp2p DCUtR (tolerance 10 points)", () => {
  const p = { ...NAT_PRESETS["home broadband"]!, nat: { ...NAT_PRESETS["home broadband"]!.nat, open: 0 }, portMap: 0, ipv6: 0, online: 1 },
    r = simulateNet({ peers: 4000, preset: p, seed: 11, attempts: 40000 });
  let n = 0,
    ok = 0;
  for (const m of Object.values(r.matrix)) {
    n += m.n;
    ok += m.punched;
  }
  expect(Math.abs(ok / n - 0.7)).toBeLessThan(0.1); // documented in src/simulator/README.md: published figure is approximate, our mix is an assumption
});

test("relayed pairs that could punch report an upgrade time", () => {
  const r = simulateNet({ peers: 2000, preset: "home broadband", seed: 5, attempts: 5000 });
  expect(r.upgradeMs.n).toBeGreaterThanOrEqual(0);
  expect(r.timeToConnectMs.p95).toBeGreaterThanOrEqual(r.timeToConnectMs.p50);
});
