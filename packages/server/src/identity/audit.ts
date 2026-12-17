import { sha256 } from "../governance/index.ts";

export interface AuditEntry { seq: number; prev: string; at: number; type: string; node?: string; data: Record<string, unknown>; hash: string }
const GENESIS = "0".repeat(64);
const bodyOf = (e: AuditEntry) => JSON.stringify([e.seq, e.prev, e.at, e.type, e.node ?? null, e.data]);

/** Append-only, hash-chained record of joins, role changes, revocations and rejected requests. Same chaining as the contribution ledger, so entries can be folded into it.
 *  ponytail: a chain detects edits and middle deletions; dropping the tail needs an external anchor (publish the head hash, or sign it with a root key). */
export class AuditLog {
  constructor(readonly entries: AuditEntry[] = [], private onAppend?: (e: AuditEntry) => void) {}
  append(type: string, data: Record<string, unknown> = {}, node?: string) {
    const prev = this.entries.at(-1)?.hash ?? GENESIS, e: AuditEntry = { seq: this.entries.length, prev, at: Date.now(), type, node, data, hash: "" };
    e.hash = sha256(bodyOf(e));
    this.entries.push(e);
    this.onAppend?.(e);
    return e;
  }
  get head() { return this.entries.at(-1)?.hash ?? GENESIS; }
}

export const verifyAudit = (entries: AuditEntry[], head?: string): { ok: boolean; badAt?: number; reason?: string } => {
  let prev = GENESIS;
  for (const e of entries) {
    if (e.prev !== prev) return { ok: false, badAt: e.seq, reason: "chain broken" };
    if (sha256(bodyOf(e)) !== e.hash) return { ok: false, badAt: e.seq, reason: "entry was modified" };
    prev = e.hash;
  }
  if (head && head !== prev) return { ok: false, badAt: entries.length, reason: "log truncated (head hash differs)" };
  return { ok: true };
};
