/** Connectivity classes, in RFC 4787 terms where they apply. */
export type Nat =
  | "open" // public IP, inbound allowed
  | "full-cone" // endpoint-independent mapping + filtering
  | "addr-restricted" // endpoint-independent mapping, filters by remote address
  | "port-restricted" // endpoint-independent mapping, filters by remote address and port
  | "symmetric" // endpoint-dependent mapping: a new port per destination
  | "cgnat" // carrier-grade double NAT: symmetric-like, small port pools, shared IPs
  | "udp-blocked" // TCP works, UDP does not (no WebRTC data channels)
  | "fw-443"; // corporate firewall: outbound TLS on 443 only

export const NATS: Nat[] = ["open", "full-cone", "addr-restricted", "port-restricted", "symmetric", "cgnat", "udp-blocked", "fw-443"];

export interface Peer {
  nat: Nat;
  /** a UPnP/NAT-PMP/PCP mapping can be opened */ portMap?: boolean;
  /** has a global IPv6 address and so does the other side */ ipv6?: boolean;
  /** NAT allows hairpinning */ hairpin?: boolean;
}

/** The path a connection ends up on. "wss" = both sides keep an outbound TLS socket to a relay or server (the last resort); "relay" = circuit relay. */
export type Path = "direct" | "port-mapped" | "hole-punched" | "relay";
export type Transport = "udp" | "tcp-wss";
export interface Outcome {
  path: Path;
  transport: Transport;
  /** ladder steps tried, in order, with whether each worked */ tried: [string, boolean][];
}

const udpOk = (n: Nat) => n !== "udp-blocked" && n !== "fw-443";
const cone = (n: Nat) => n === "full-cone" || n === "addr-restricted" || n === "port-restricted";
const hard = (n: Nat) => n === "symmetric" || n === "cgnat";

/** Can simultaneous-open hole punching succeed between two UDP-capable peers? Cone<->cone always; cone<->symmetric only when the cone side does not filter by port (full-cone / address-restricted, the symmetric side's port is learned from the packet); symmetric<->symmetric never (random ports, CGNAT pools). */
export const punches = (a: Nat, b: Nat) => {
  if (!udpOk(a) || !udpOk(b)) return false;
  if (a === "open" || b === "open") return true;
  if (hard(a) && hard(b)) return false;
  if (hard(a) || hard(b)) {
    const c = hard(a) ? b : a;
    return c === "full-cone" || c === "addr-restricted";
  }
  return true;
};

/** The connectivity ladder, in order: (1) direct dial of a public address, (2) automatic port mapping, (3) hole punching (UDP only), (4) relay. Always ends somewhere: any outbound-443 node can reach a relay. */
export const connect = (a: Peer, b: Peer, o: { sameLan?: boolean } = {}): Outcome => {
  const tried: [string, boolean][] = [],
    done = (path: Path, transport: Transport): Outcome => ({ path, transport, tried });
  const direct = a.nat === "open" || b.nat === "open" || (!!a.ipv6 && !!b.ipv6);
  tried.push(["direct dial", direct]);
  if (direct) return done("direct", udpOk(a.nat) && udpOk(b.nat) ? "udp" : "tcp-wss");
  if (o.sameLan) {
    const h = !!a.hairpin && !!b.hairpin;
    tried.push(["same-LAN hairpin", h]);
    if (h) return done("direct", "udp");
  }
  const mapped = !!a.portMap || !!b.portMap;
  tried.push(["port mapping (UPnP/NAT-PMP/PCP)", mapped]);
  if (mapped) return done("port-mapped", udpOk(a.nat) && udpOk(b.nat) ? "udp" : "tcp-wss");
  const p = punches(a.nat, b.nat);
  tried.push(["hole punching", p]);
  if (p) return done("hole-punched", "udp");
  tried.push(["relay", true]);
  return done("relay", udpOk(a.nat) && udpOk(b.nat) ? "udp" : "tcp-wss"); // relay over WSS when UDP is unavailable
};

/** What the probe saw (STUN-like checks against two servers plus unsolicited inbound packets). */
export interface Observation {
  /** local address equals the address the servers saw */ publicIp: boolean;
  udp: boolean;
  tcp443: boolean;
  /** mapped (ip,port) seen by server 1 and server 2 from the SAME local socket */ mapped1?: string;
  mapped2?: string;
  /** server 1 reached us from a different IP / the same IP but a different port */ fromOtherIp?: boolean;
  fromOtherPort?: boolean;
  /** the router answered a UPnP/NAT-PMP mapping request */ portMap?: boolean;
  /** observed external IP lies in 100.64.0.0/10 (RFC 6598) or the router's WAN address is private */ sharedAddress?: boolean;
}

export const classify = (o: Observation): Nat => {
  if (!o.udp) return o.tcp443 ? "udp-blocked" : "fw-443";
  if (o.publicIp) return "open";
  if (o.sharedAddress) return "cgnat";
  if (o.mapped1 && o.mapped2 && o.mapped1 !== o.mapped2) return "symmetric";
  if (o.fromOtherIp) return "full-cone";
  if (o.fromOtherPort) return "addr-restricted";
  return "port-restricted";
};
