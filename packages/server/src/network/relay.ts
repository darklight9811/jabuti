/** End-to-end encrypted relay circuits. The relay only ever sees ciphertext frames and metadata (who, when, how many bytes) and enforces quotas; it cannot read or alter payloads without detection (AES-GCM authentication). */

const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b instanceof Uint8Array ? b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) : b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (h: string) => Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));

/** One end's key material for a circuit: X25519 keypair; the shared secret is turned into an AES-GCM key bound to the circuit id. */
export const newEnd = async () => {
  const k = (await crypto.subtle.generateKey("X25519", true, ["deriveBits"])) as CryptoKeyPair;
  return { pub: hex(await crypto.subtle.exportKey("raw", k.publicKey)), priv: k.privateKey };
};
export const sessionKey = async (priv: CryptoKey, theirPub: string, circuit: string) => {
  const their = await crypto.subtle.importKey("raw", unhex(theirPub), "X25519", false, []), bits = await crypto.subtle.deriveBits({ name: "X25519", public: their }, priv, 256);
  const salt = new TextEncoder().encode(`jabuti-circuit|${circuit}`), base = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt, info: new Uint8Array() }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
};
/** frame = 12-byte nonce (counter, so replays/reordering are detectable) + ciphertext. */
export const seal = async (key: CryptoKey, counter: number, data: Uint8Array) => {
  const iv = new Uint8Array(12); new DataView(iv.buffer).setBigUint64(4, BigInt(counter));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data as BufferSource)), out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return out;
};
export const open = async (key: CryptoKey, frame: Uint8Array, expectCounter: number) => {
  const iv = frame.slice(0, 12);
  if (Number(new DataView(iv.buffer, iv.byteOffset).getBigUint64(4)) !== expectCounter) throw new Error("replayed or reordered frame");
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, frame.slice(12)));
};

export interface RelayLimits { maxCircuits: number; maxBytesPerCircuit: number; maxFrameBytes: number; maxMs: number; /** per-node concurrent circuits, so one node cannot hog the relay */ perNode: number }
export const defaultRelayLimits: RelayLimits = { maxCircuits: 64, maxBytesPerCircuit: 64 * 2 ** 20, maxFrameBytes: 256 * 1024, maxMs: 3_600_000, perNode: 4 };

export interface Circuit { id: string; a: string; b: string; bytes: number; frames: number; opened: number; closed?: string; inbox: Record<string, Uint8Array[]> }

/** The relay core (transport-agnostic): open circuits between two authenticated nodes, forward opaque frames, enforce quotas, close cleanly. No exit capability: both ends must be named nodes. */
export class Relay {
  readonly circuits = new Map<string, Circuit>();
  /** metadata-only log: no payloads, ever */
  readonly log: { at: number; circuit: string; event: string; bytes?: number }[] = [];
  constructor(public limits: RelayLimits = defaultRelayLimits, private now = () => Date.now()) {}
  private count(node: string) { return [...this.circuits.values()].filter((c) => !c.closed && (c.a === node || c.b === node)).length; }

  open(a: string, b: string) {
    if (a === b) throw new Error("a circuit needs two different nodes");
    if ([...this.circuits.values()].filter((c) => !c.closed).length >= this.limits.maxCircuits) throw new Error("relay full");
    if (this.count(a) >= this.limits.perNode || this.count(b) >= this.limits.perNode) throw new Error("per-node circuit limit");
    const id = hex(crypto.getRandomValues(new Uint8Array(8))), c: Circuit = { id, a, b, bytes: 0, frames: 0, opened: this.now(), inbox: { [a]: [], [b]: [] } };
    this.circuits.set(id, c);
    this.log.push({ at: c.opened, circuit: id, event: "open" });
    return id;
  }
  close(id: string, why = "closed") { const c = this.circuits.get(id); if (c && !c.closed) { c.closed = why; this.log.push({ at: this.now(), circuit: id, event: why, bytes: c.bytes }); } }
  /** `from` sends a frame to the other end. Over-quota, oversize and expired circuits are closed with a reason both ends can see. */
  forward(id: string, from: string, frame: Uint8Array) {
    const c = this.circuits.get(id);
    if (!c || (c.a !== from && c.b !== from)) throw new Error("no such circuit");
    if (c.closed) throw new Error(`circuit closed: ${c.closed}`);
    if (this.now() - c.opened > this.limits.maxMs) { this.close(id, "duration quota"); throw new Error("circuit closed: duration quota"); }
    if (frame.length > this.limits.maxFrameBytes) { this.close(id, "frame too large"); throw new Error("circuit closed: frame too large"); }
    if (c.bytes + frame.length > this.limits.maxBytesPerCircuit) { this.close(id, "byte quota"); throw new Error("circuit closed: byte quota"); }
    c.bytes += frame.length; c.frames++;
    c.inbox[from === c.a ? c.b : c.a]!.push(frame);
  }
  receive(id: string, node: string) { const c = this.circuits.get(id); if (!c) throw new Error("no such circuit"); const q = c.inbox[node]; if (!q) throw new Error("not your circuit"); return q.splice(0); }
  /** What a relay operator may see about a node: counts only. */
  stats() { const o: Record<string, { circuits: number; bytes: number }> = {}; for (const c of this.circuits.values()) for (const n of [c.a, c.b]) { const s = (o[n] ??= { circuits: 0, bytes: 0 }); s.circuits++; s.bytes += c.bytes; } return o; }
}
