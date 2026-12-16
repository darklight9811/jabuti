import { sha256, sign, verify, type Identity } from "../governance/index.ts";
import type { Verdict } from "./strategy.ts";

/** One signed line per update. `hash` covers the previous entry's hash, so history cannot be edited without breaking every later line. */
export interface LedgerEntry { seq: number; prev: string; at: number; step: number; accepted: string[]; rejected: Verdict["rejected"]; weights: string; hash: string; sig: string }

const GENESIS = "0".repeat(64);
const bodyOf = (e: LedgerEntry) => JSON.stringify({ seq: e.seq, prev: e.prev, at: e.at, step: e.step, accepted: e.accepted, rejected: e.rejected, weights: e.weights });

export class Ledger {
  readonly entries: LedgerEntry[] = [];
  private prev = GENESIS;
  private pending: Promise<unknown>[] = [];
  constructor(readonly id: Identity) {}
  append(step: number, v: Verdict, weights: Uint8Array) {
    const e: LedgerEntry = { seq: this.entries.length, prev: this.prev, at: Date.now(), step, accepted: v.accepted, rejected: v.rejected, weights: sha256(weights), hash: "", sig: "" };
    e.hash = sha256(bodyOf(e));
    this.prev = e.hash;
    this.entries.push(e);
    this.pending.push(sign(this.id, e.hash).then((s) => (e.sig = s)));
  }
  /** Wait until every entry is signed. */
  flush = async () => { await Promise.all(this.pending); this.pending = []; };
}

/** Check chain, hashes and signatures. Anyone with the public key can run this on a downloaded ledger. */
export const verifyLedger = async (entries: LedgerEntry[], publicKey: string): Promise<{ ok: boolean; badAt?: number; reason?: string }> => {
  let prev = GENESIS;
  for (const e of entries) {
    const bad = (reason: string) => ({ ok: false, badAt: e.seq, reason });
    if (e.prev !== prev) return bad("chain broken");
    if (sha256(bodyOf(e)) !== e.hash) return bad("entry was modified");
    if (!(await verify(publicKey, e.hash, e.sig).catch(() => false))) return bad("bad signature");
    prev = e.hash;
  }
  return { ok: true };
};

export interface Trust { accepted: number; rejected: number; last?: string }

/** Per-worker acceptance record + optional ledger. Shared by coordinators and aggregators. */
export class Book {
  readonly trust = new Map<string, Trust>();
  ledger: Ledger | null = null;
  record(step: number, v: Verdict, weights: () => Float32Array) {
    const t = (w: string) => this.trust.get(w) ?? (this.trust.set(w, { accepted: 0, rejected: 0 }), this.trust.get(w)!);
    for (const w of v.accepted) t(w).accepted++;
    for (const r of v.rejected) { const x = t(r.worker); x.rejected++; x.last = r.reason; }
    if (this.ledger) { const w = weights(); this.ledger.append(step, v, new Uint8Array(w.buffer, w.byteOffset, w.byteLength)); }
  }
  /** Reputation in [0,1]: share of this worker's updates that were used (smoothed so newcomers start at 0.5). */
  score = (w: string) => { const t = this.trust.get(w); return t ? (t.accepted + 1) / (t.accepted + t.rejected + 2) : 0.5; };
  table = () => Object.fromEntries([...this.trust].map(([w, t]) => [w, { ...t, score: this.score(w) }]));
}
