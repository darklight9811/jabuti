import { sha256, sign, verify, type Identity } from "../governance/index.ts";
import type { JobConfig } from "../distributed/protocol.ts";

/** candidate (an abstractor forwarded a result) -> evaluated (eval results attached) -> gated (safety/regression gates passed) -> signed (root or quorum signature) -> published. */
export type Stage = "candidate" | "evaluated" | "gated" | "signed" | "published" | "rejected";
export interface Candidate { ref: string; step: number; from: string; stage: Stage; at: number; eval?: Record<string, number>; gate?: { pass: boolean; failures: string[] }; official?: Official; reason?: string }
/** What contributors trust: a ref the root (or quorum) signed after the gates. The root verifies by hash; it never redoes the work. */
export interface Official { ref: string; step: number; publisher: string; at: number; approvals: string[]; sig: string }

const officialMsg = (o: Omit<Official, "sig">) => `jabuti-official|${o.ref}|${o.step}|${o.publisher}|${o.at}|${[...o.approvals].sort().join(",")}`;

export class Pipeline {
  readonly items: Candidate[] = [];
  constructor(private rootKey: Identity, private now = () => Date.now()) {}
  private find(ref: string) { const c = this.items.find((x) => x.ref === ref); if (!c) throw new Error("unknown candidate"); return c; }
  /** Abstractors forward candidates upward. */
  submit(ref: string, step: number, from: string) {
    if (this.items.some((x) => x.ref === ref)) throw new Error("already submitted");
    const c: Candidate = { ref, step, from, stage: "candidate", at: this.now() };
    this.items.push(c);
    return c;
  }
  private at(c: Candidate, from: Stage, to: Stage) { if (c.stage !== from) throw new Error(`${c.ref.slice(0, 8)} is ${c.stage}, expected ${from}`); c.stage = to; }
  evaluate(ref: string, results: Record<string, number>) { const c = this.find(ref); this.at(c, "candidate", "evaluated"); c.eval = results; return c; }
  gate(ref: string, g: { pass: boolean; failures: string[] }) { const c = this.find(ref); this.at(c, "evaluated", g.pass ? "gated" : "rejected"); c.gate = g; if (!g.pass) c.reason = g.failures.join("; "); return c; }
  /** `approvals` = root node ids that approved (from a quorum proposal when k>1). */
  async sign(ref: string, approvals: string[]) {
    const c = this.find(ref); this.at(c, "gated", "signed");
    const o: Omit<Official, "sig"> = { ref, step: c.step, publisher: this.rootKey.publicKey, at: this.now(), approvals };
    c.official = { ...o, sig: await sign(this.rootKey, officialMsg(o)) };
    return c.official;
  }
  publish(ref: string) { const c = this.find(ref); this.at(c, "signed", "published"); return c; }
  /** What may be served as official: only published, signed entries. */
  official(ref: string) { const c = this.items.find((x) => x.ref === ref && x.stage === "published"); return c?.official; }
  list() { return this.items.map(({ official: _o, ...c }) => c); }
}

export const verifyOfficial = (o: Official, trusted: string[]) => trusted.includes(o.publisher) ? verify(o.publisher, officialMsg(o), o.sig).catch(() => false) : Promise.resolve(false);

/** Declarative, versioned job definition signed by the root. Contributors run jobs only if the signature, the trusted publisher and (optionally) their pinned hash match. Never code. */
export interface SignedJob { version: number; job: JobConfig; hash: string; publisher: string; sig: string }
export const signJob = async (root: Identity, job: JobConfig, version: number): Promise<SignedJob> => {
  const hash = sha256(JSON.stringify(job));
  return { version, job, hash, publisher: root.publicKey, sig: await sign(root, `jabuti-job|${version}|${hash}`) };
};
export const acceptJob = async (s: SignedJob, trusted: string[], pin?: { version?: number; hash?: string }) => {
  if (!trusted.includes(s.publisher)) throw new Error("job publisher is not trusted");
  if (sha256(JSON.stringify(s.job)) !== s.hash) throw new Error("job was modified (hash mismatch)");
  if (!(await verify(s.publisher, `jabuti-job|${s.version}|${s.hash}`, s.sig).catch(() => false))) throw new Error("bad job signature");
  if (pin?.hash && pin.hash !== s.hash) throw new Error("job does not match the pinned hash");
  if (pin?.version !== undefined && pin.version !== s.version) throw new Error("job version does not match the pin");
  return s.job;
};
