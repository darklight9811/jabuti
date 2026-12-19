import { hex, unhex } from "../../governance/index.ts";
import { vec } from "../../native/vec.ts";
const ECDH = { name: "ECDH", namedCurve: "P-256" } as const;

/** Per-job key pair: peers agree on a secret with every other peer; the coordinator only ever relays public keys. */
export const newKeyPair = async () => {
  const k = (await crypto.subtle.generateKey(ECDH, true, ["deriveBits"])) as CryptoKeyPair;
  return { publicKey: hex(await crypto.subtle.exportKey("raw", k.publicKey)), privateKey: k.privateKey };
};

const secret = async (priv: CryptoKey, otherPub: string) =>
  new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: await crypto.subtle.importKey("raw", unhex(otherPub), ECDH, false, []) }, priv, 256));

/** n pseudo-random u32 from a shared secret and a per-round label (SHA-256 in counter mode). */
const stream = (s: Uint8Array, label: string, n: number) => {
  const out = new Uint32Array(n),
    ctr = new Uint8Array(4),
    dv = new DataView(ctr.buffer);
  for (let c = 0, o = 0; o < n; c++) {
    dv.setUint32(0, c);
    const d = new Bun.CryptoHasher("sha256").update(s).update(label).update(ctr).digest(),
      v = new DataView(d.buffer, d.byteOffset, 32);
    for (let k = 0; k < 8 && o < n; k++) out[o++] = v.getUint32(k * 4);
  }
  return out;
};

export interface Roster {
  epoch: number;
  keys: Record<string, string>;
}
/** Names the exact set of participants a mask was built against, so a stale mask is recognised and bounced instead of corrupting the sum. */
export const rosterTag = (r: Roster) => `${r.epoch}.${new Bun.CryptoHasher("sha256").update(Object.keys(r.keys).sort().join(",")).digest("hex").slice(0, 8)}`;
/** Fixed-point scale: |coordinate| <= clip, up to ~64 participants stay inside 2^31. */
export const scaleFor = (clip: number) => 2 ** 24 / clip;

/** Fixed-point encode `update` and add +mask for every peer after you in id order and -mask for every peer before you. Across the whole roster the masks cancel mod 2^32; alone, the result is uniform noise. */
export const maskUpdate = async (o: { update: Float32Array; clip: number; me: string; roster: Roster; priv: CryptoKey; step: number }) => {
  const scale = scaleFor(o.clip),
    r = vec(),
    label = `${o.step}:${rosterTag(o.roster)}`;
  const q = r ? r.fixed(o.update, scale) : new Uint32Array(o.update.length);
  if (!r) for (let i = 0; i < q.length; i++) q[i] = Math.round(o.update[i]! * scale);
  for (const j of Object.keys(o.roster.keys)) {
    if (j === o.me) continue;
    const s = await secret(o.priv, o.roster.keys[j]!);
    if (r) {
      r.mask(q, s, label, o.me > j);
      continue;
    }
    const m = stream(s, label, q.length);
    if (o.me < j) for (let i = 0; i < q.length; i++) q[i]! += m[i]!;
    else for (let i = 0; i < q.length; i++) q[i]! -= m[i]!;
  }
  return new Uint8Array(q.buffer);
};

/** Sum the masked vectors (mod 2^32) and read the result as signed fixed-point: the sum of the true updates, nothing else. */
export const sumMasked = (parts: Uint8Array[], clip: number) => {
  const acc = new Uint32Array(parts[0]!.length / 4),
    r = vec();
  for (const p of parts) {
    if (r) {
      r.addU32(acc, p);
      continue;
    }
    const u = new Uint32Array(p.buffer.slice(p.byteOffset, p.byteOffset + p.byteLength));
    for (let i = 0; i < acc.length; i++) acc[i]! += u[i]!;
  }
  if (r) return r.unfix(acc, scaleFor(clip));
  const s = new Int32Array(acc.buffer),
    scale = scaleFor(clip),
    out = new Float32Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s[i]! / scale;
  return out;
};
