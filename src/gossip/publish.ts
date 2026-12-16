import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addPath, type ChunkStore } from "../chunks/index.ts";
import { sign, verify, type Identity } from "../governance/index.ts";
import type { GPT } from "../model/index.ts";
import { saveCheckpoint } from "../training/index.ts";

/** A checkpoint ref (content hash in the chunk store) vouched for by one peer's signature. */
export interface SignedCheckpoint { ref: string; step: number; publisher: string; sig: string; at: number }

/** Whose turn it is: peers (by public key, sorted) take turns, `every` steps each, so no single peer controls what the swarm releases. */
export const publisherFor = (keys: string[], step: number, every: number) => [...keys].sort()[Math.floor(step / every) % keys.length]!;

const msg = (ref: string, step: number) => `jabuti-checkpoint:${ref}:${step}`;

export const publishCheckpoint = async (store: ChunkStore, id: Identity, model: GPT, step: number, meta: Record<string, unknown> = {}): Promise<SignedCheckpoint> => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-pub-")), name = `swarm-${step}.ckpt`;
  await saveCheckpoint(join(dir, name), model, step, meta);
  const { ref } = await addPath(store, join(dir, name), name, "base");
  return { ref, step, publisher: id.publicKey, sig: await sign(id, msg(ref, step)), at: Date.now() };
};

/** Valid if the signer is trusted and signed exactly this ref+step, and (when `every` is given) it was that signer's turn. The ref's bytes are then self-verifying via the chunk store. */
export const verifyCheckpoint = async (sc: SignedCheckpoint, trusted: string[], every?: number) =>
  trusted.includes(sc.publisher) && (every === undefined || publisherFor(trusted, sc.step, every) === sc.publisher) && (await verify(sc.publisher, msg(sc.ref, sc.step), sc.sig).catch(() => false));
