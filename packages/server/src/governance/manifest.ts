import { sha256 } from "./hash.ts";
import { type Identity, sign, verify } from "./sign.ts";

export interface Entry { id: string; sha256: string; bytes: number }
export interface Manifest { source: string; license: string; origin: string; signer: string; at: number; entries: Entry[]; root: string; signature: string }

const rootOf = (entries: Entry[]) => sha256(entries.map((e) => `${e.id}:${e.sha256}`).join("\n"));
const message = (m: Pick<Manifest, "source" | "license" | "origin" | "root">) => `${m.source}|${m.license}|${m.origin}|${m.root}`;

export const entryOf = (id: string, raw: string | Uint8Array): Entry => ({ id, sha256: sha256(raw), bytes: typeof raw === "string" ? Buffer.byteLength(raw) : raw.length });

/** Hash every sample, then sign (source, licence, origin, root hash) with this node's key. */
export const buildManifest = async (id: Identity, source: string, license: string, origin: string, samples: AsyncIterable<{ id: string; raw: unknown }>): Promise<Manifest> => {
  const entries: Entry[] = [];
  for await (const s of samples) entries.push(entryOf(s.id, s.raw as string | Uint8Array));
  const m = { source, license, origin, root: rootOf(entries) };
  return { ...m, signer: id.publicKey, at: Date.now(), entries, signature: await sign(id, message(m)) };
};

/** Signature valid AND root matches entries. */
export const verifyManifest = async (m: Manifest) => rootOf(m.entries) === m.root && (await verify(m.signer, message(m), m.signature));

/** What changed on disk since signing. */
export const drift = (m: Manifest, current: Entry[]) => {
  const was = new Map(m.entries.map((e) => [e.id, e.sha256])), now = new Map(current.map((e) => [e.id, e.sha256]));
  return {
    added: current.filter((e) => !was.has(e.id)).map((e) => e.id),
    removed: m.entries.filter((e) => !now.has(e.id)).map((e) => e.id),
    modified: current.filter((e) => was.has(e.id) && was.get(e.id) !== e.sha256).map((e) => e.id),
  };
};
