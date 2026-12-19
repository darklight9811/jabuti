import { expect, test } from "bun:test";
import { rng } from "../tensor/index.ts";
import { admit, defaultSettings, FairQueue, selectRelays } from "./index.ts";

test("admission control returns clear codes: hours, cap, busy", () => {
  const st = (o: object = {}) => ({ circuits: 0, monthBytes: 0, hourUtc: 12, ...o });
  expect(admit(defaultSettings, st())).toBeNull();
  expect(admit({ ...defaultSettings, hours: [20, 24] }, st())).toMatchObject({ code: 503 });
  expect(admit(defaultSettings, st({ monthBytes: 300e9 }))).toMatchObject({ code: 507 });
  expect(admit(defaultSettings, st({ circuits: 32 }))).toMatchObject({ code: 429, why: "relay busy" });
});

test("selection is weighted-random: spreads load and avoids saturated relays", () => {
  const r = rng(1),
    cands = [
      { id: "good1", mbps: 50, rttMs: 20, load: 0.1 },
      { id: "good2", mbps: 40, rttMs: 30, load: 0.2 },
      { id: "meh", mbps: 20, rttMs: 80, load: 0.5 },
      { id: "busy", mbps: 50, rttMs: 20, load: 0.99 },
    ];
  const first = new Map<string, number>();
  for (let i = 0; i < 2000; i++) {
    const p = selectRelays(cands, 1, r)[0]!.id;
    first.set(p, (first.get(p) ?? 0) + 1);
  }
  expect(first.get("good1")!).toBeGreaterThan(first.get("meh")!); // better is likelier...
  expect(first.get("good2")!).toBeGreaterThan(100); // ...but not winner-take-all (no hot spot)
  expect(first.get("busy")!).toBeLessThan(first.get("good1")! / 3); // saturated relays are avoided
});

test("fair queue: control before bulk, per-circuit cap, bulk refused when a direct path exists", () => {
  const q = new FairQueue(1000);
  expect(() => q.push("c1", "bulk", 100, true)).toThrow("direct or seeder");
  for (let i = 0; i < 6; i++) q.push("hog", "delta", 400);
  q.push("small", "delta", 400);
  q.push("c", "control", 100);
  q.push("c", "bulk", 500);
  const sent = q.round(2000);
  expect(sent[0]!.cls).toBe("control");
  const hog = sent.filter((s) => s.circuit === "hog").reduce((a, s) => a + s.bytes, 0);
  expect(hog).toBeLessThanOrEqual(1200); // per-circuit cap per class per round: one circuit cannot take the whole round
  expect(sent.some((s) => s.circuit === "small")).toBe(true); // others still get served
  expect(q.pending()).toBeGreaterThan(0);
});
