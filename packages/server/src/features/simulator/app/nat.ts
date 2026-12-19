import { connect, NATS, type Nat, type Outcome, type Peer } from "../../network/index.ts";
import { rng } from "../../tensor/index.ts";

/** Population mixes (fractions per NAT class). ASSUMPTIONS, not measurements: home = mostly cone NATs with a symmetric/CGNAT tail; mobile = CGNAT dominated; university = mostly public; hostile = mostly symmetric/CGNAT/blocked UDP. Edit freely; they are plain data. */
export interface Preset {
  nat: Partial<Record<Nat, number>>;
  /** share of peers that can open a UPnP/NAT-PMP mapping */ portMap: number;
  /** share with global IPv6 */ ipv6: number;
  hairpin: number;
  /** share willing and able to relay (must be reachable: open NAT) */ relayShare: number;
  /** uplink Mbit/s, latency ms (median) */ uplinkMbps: number;
  rttMs: number;
  /** share of peers online at a random moment (diurnal availability) */ online: number;
}
export const PRESETS: Record<string, Preset> = {
  "home broadband": {
    nat: { open: 0.05, "full-cone": 0.15, "addr-restricted": 0.1, "port-restricted": 0.4, symmetric: 0.2, cgnat: 0.1 },
    portMap: 0.5,
    ipv6: 0.25,
    hairpin: 0.3,
    relayShare: 0.5,
    uplinkMbps: 10,
    rttMs: 40,
    online: 0.6,
  },
  "mobile-heavy": {
    nat: { open: 0.01, "full-cone": 0.04, "port-restricted": 0.15, symmetric: 0.25, cgnat: 0.5, "udp-blocked": 0.05 },
    portMap: 0.02,
    ipv6: 0.4,
    hairpin: 0.1,
    relayShare: 0.3,
    uplinkMbps: 5,
    rttMs: 70,
    online: 0.5,
  },
  university: {
    nat: { open: 0.5, "full-cone": 0.1, "port-restricted": 0.2, symmetric: 0.05, "fw-443": 0.15 },
    portMap: 0.1,
    ipv6: 0.5,
    hairpin: 0.5,
    relayShare: 0.6,
    uplinkMbps: 100,
    rttMs: 20,
    online: 0.7,
  },
  hostile: {
    nat: { "port-restricted": 0.1, symmetric: 0.35, cgnat: 0.3, "udp-blocked": 0.1, "fw-443": 0.15 },
    portMap: 0.01,
    ipv6: 0.05,
    hairpin: 0.05,
    relayShare: 0.05,
    uplinkMbps: 3,
    rttMs: 90,
    online: 0.5,
  },
};

export type RelayMode = "good" | "slow" | "dropping" | "tampering" | "offline";
export interface SimPeer extends Peer {
  id: number;
  online: boolean;
  relay?: { mode: RelayMode; capMbps: number; circuits: number; bytes: number; /** failures seen by clients: relay selection avoids it (reputation) */ strikes: number };
  rttMs: number;
  uplinkMbps: number;
}

export interface NetOpts {
  peers: number;
  preset: string | Preset;
  seed?: number;
  /** connection attempts between random online pairs */ attempts?: number;
  /** MB moved per connection (control + deltas) and how long it stays idle between messages */ mbPerConn?: number;
  /** share of relays that misbehave, split evenly over slow/dropping/tampering/offline */ badRelays?: number;
  /** root signalling capacity (messages/s) and the simulated window (s) the attempts are spread over */ rootCapacity?: number;
  windowSec?: number;
  /** the root's small default relay (bootstrap, strict limits): max circuits it will carry; 0 = none */ rootRelayCircuits?: number;
}

const pick = <T>(r: () => number, w: [T, number][]) => {
  const t = w.reduce((a, [, x]) => a + x, 0);
  let u = r() * t;
  for (const [v, x] of w) if ((u -= x) <= 0) return v;
  return w[w.length - 1]![0];
};

/** Virtual-time network simulation: no sockets, no sleeping, so 1,000+ peers run in milliseconds and the same seed gives the same result. */
export const simulateNet = (o: NetOpts) => {
  const r = rng(o.seed ?? 1),
    preset = typeof o.preset === "string" ? PRESETS[o.preset]! : o.preset;
  if (!preset) throw new Error(`unknown preset ${o.preset}`);
  const weights = Object.entries(preset.nat) as [Nat, number][],
    bad: RelayMode[] = ["slow", "dropping", "tampering", "offline"];
  const peers: SimPeer[] = Array.from({ length: o.peers }, (_, id) => {
    const nat = pick(r, weights);
    const p: SimPeer = {
      id,
      nat,
      portMap: r() < preset.portMap,
      ipv6: r() < preset.ipv6,
      hairpin: r() < preset.hairpin,
      online: r() < preset.online,
      rttMs: preset.rttMs * (0.5 + r()),
      uplinkMbps: preset.uplinkMbps * (0.3 + 1.4 * r()),
    };
    if (nat === "open" && r() < preset.relayShare) p.relay = { mode: r() < (o.badRelays ?? 0) ? bad[Math.floor(r() * bad.length)]! : "good", capMbps: p.uplinkMbps, circuits: 0, bytes: 0, strikes: 0 };
    return p;
  });
  const relays = peers.filter((p) => p.relay),
    online = peers.filter((p) => p.online);
  const rootRelay: SimPeer = { id: -1, nat: "open", online: true, rttMs: preset.rttMs, uplinkMbps: 20, relay: { mode: "good", capMbps: 20, circuits: 0, bytes: 0, strikes: 0 } },
    rootMax = o.rootRelayCircuits ?? 200;
  const attempts = o.attempts ?? o.peers * 2,
    mb = o.mbPerConn ?? 5,
    window = o.windowSec ?? 3600,
    cap = o.rootCapacity ?? Infinity;
  const matrix: Record<string, { n: number; ok: number; direct: number; mapped: number; punched: number; relay: number }> = {},
    key = (a: Nat, b: Nat) => [a, b].sort().join("|");
  const times: number[] = [],
    upgrades: number[] = [],
    root = { msgs: 0, bytes: 0, refused: 0, peakPerSec: 0 },
    perSec = new Map<number, number>();
  let rootRefusals = 0,
    relayed = 0,
    direct = 0,
    failed = 0,
    failovers = 0,
    relayBytes = 0,
    totalBytes = 0,
    tamperCaught = 0;

  for (let i = 0; i < attempts && online.length > 1; i++) {
    const a = online[Math.floor(r() * online.length)]!,
      b = online[Math.floor(r() * online.length)]!;
    if (a === b) continue;
    const t = Math.floor((i / attempts) * window),
      m = (matrix[key(a.nat, b.nat)] ??= { n: 0, ok: 0, direct: 0, mapped: 0, punched: 0, relay: 0 });
    m.n++;
    // signalling through the root: 2 messages of ~500 B per attempt (offer/answer), only for the punching and relay-setup rungs; capacity limited
    const o2: Outcome = connect(a, b, { sameLan: false });
    let delay = 0;
    if (o2.path !== "direct") {
      const used = perSec.get(t) ?? 0;
      if (used + 2 > cap) {
        root.refused++;
        failed++;
        continue;
      }
      perSec.set(t, used + 2);
      root.msgs += 2;
      root.bytes += 1000;
      root.peakPerSec = Math.max(root.peakPerSec, used + 2);
    }
    const rtt = (a.rttMs + b.rttMs) / 2;
    if (o2.path === "direct") {
      m.direct++;
      direct++;
      delay = rtt;
    } else if (o2.path === "port-mapped") {
      m.mapped++;
      direct++;
      delay = 2 * rtt;
    } else if (o2.path === "hole-punched") {
      m.punched++;
      direct++;
      delay = 4 * rtt;
    } else {
      // relay: pick the least loaded good-looking relay, fail over past misbehaving ones (e2e crypto catches tampering)
      let ok = false,
        tries = 0;
      const order = [...relays].sort((x, y) => x.relay!.circuits + 20 * x.relay!.strikes - (y.relay!.circuits + 20 * y.relay!.strikes) + (r() - 0.5) * 2).slice(0, 4);
      if (rootMax) order.push(rootRelay); // bootstrap relay of last resort, strictly limited
      for (const rl of order) {
        if (rl === rootRelay && rl.relay!.circuits >= rootMax) {
          rootRefusals++;
          continue;
        }
        tries++;
        const md = rl.relay!.mode;
        if (md === "offline") {
          rl.relay!.strikes++;
          delay += 3000;
          continue;
        } // connect timeout
        if (md === "dropping") {
          rl.relay!.strikes++;
          delay += 5000;
          continue;
        } // handshake never completes
        if (md === "tampering") {
          rl.relay!.strikes++;
          tamperCaught++;
          continue;
        } // AEAD verification fails immediately: detected, next relay
        rl.relay!.circuits++;
        rl.relay!.bytes += mb * 1e6;
        relayBytes += mb * 1e6;
        delay += 2 * rtt + (md === "slow" ? 800 : 0);
        ok = true;
        break;
      }
      failovers += Math.max(0, tries - 1);
      if (!ok) {
        failed++;
        continue;
      }
      m.relay++;
      relayed++;
      if (punches2(a, b)) upgrades.push(3 * rtt + 500); // background punch while already relayed
    }
    m.ok++;
    times.push(delay);
    totalBytes += mb * 1e6;
  }
  const pct = (xs: number[], p: number) => {
    const s = [...xs].sort((x, y) => x - y);
    return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0;
  };
  const loads = relays.map((p) => p.relay!.bytes),
    top = Math.max(0, ...loads);
  return {
    peers: o.peers,
    online: online.length,
    attempts,
    connected: times.length,
    failed,
    successRate: times.length / Math.max(1, times.length + failed),
    shares: { direct: direct / Math.max(1, times.length), relayed: relayed / Math.max(1, times.length) },
    relayedTrafficShare: relayBytes / Math.max(1, totalBytes),
    timeToConnectMs: { p50: pct(times, 50), p95: pct(times, 95) },
    upgradeMs: { n: upgrades.length, p50: pct(upgrades, 50) },
    relays: {
      rootRelayCircuits: rootRelay.relay!.circuits,
      rootRelayRefused: rootRefusals,
      count: relays.length,
      maxMB: top / 1e6,
      meanMB: loads.reduce((x, y) => x + y, 0) / Math.max(1, loads.length) / 1e6,
      failovers,
      tamperCaught,
    },
    root,
    matrix,
  };
};
const punches2 = (a: Peer, b: Peer) => connect({ ...a, portMap: false, ipv6: false }, { ...b, portMap: false, ipv6: false }).path === "hole-punched";

/** UDP mapping lifetime (seconds) by NAT kind; idle connections die when nothing refreshes the mapping. Keepalives (every `keepaliveSec`) fix it. */
export const MAPPING_TTL: Partial<Record<Nat, number>> = { "full-cone": 60, "addr-restricted": 60, "port-restricted": 30, symmetric: 30, cgnat: 20 };
export const connectionAlive = (a: Nat, b: Nat, idleSec: number, keepaliveSec?: number) => {
  const ttl = Math.min(MAPPING_TTL[a] ?? Infinity, MAPPING_TTL[b] ?? Infinity);
  return ttl === Infinity || (keepaliveSec !== undefined && keepaliveSec < ttl) || idleSec < ttl;
};
export { NATS };
