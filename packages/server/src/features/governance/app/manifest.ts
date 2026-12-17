import { sha256 } from "../helpers/hash.ts";

export interface Entry { id: string; sha256: string; bytes: number }
export interface Manifest { source: string; license: string; origin: string; at: number; entries: Entry[]; root: string }

const rootOf = (entries: Entry[]) => sha256(entries.map((e) => `${e.id}:${e.sha256}`).join("\n"));

export const entryOf = (id: string, raw: string | Uint8Array): Entry => ({ id, sha256: sha256(raw), bytes: typeof raw === "string" ? Buffer.byteLength(raw) : raw.length });

/** Hash every sample: one entry each, and a root over all of them. */
export const buildManifest = async (source: string, license: string, origin: string, samples: AsyncIterable<{ id: string; raw: unknown }>): Promise<Manifest> => {
  const entries: Entry[] = [];
  for await (const s of samples) entries.push(entryOf(s.id, s.raw as string | Uint8Array));
  return { source, license, origin, root: rootOf(entries), at: Date.now(), entries };
};

/** The root still matches the entries (nothing was edited in the file). */
export const verifyManifest = (m: Manifest) => rootOf(m.entries) === m.root;

/** What changed on disk since the manifest was built. */
export const drift = (m: Manifest, current: Entry[]) => {
  const was = new Map(m.entries.map((e) => [e.id, e.sha256])), now = new Map(current.map((e) => [e.id, e.sha256]));
  return {
    added: current.filter((e) => !was.has(e.id)).map((e) => e.id),
    removed: m.entries.filter((e) => !now.has(e.id)).map((e) => e.id),
    modified: current.filter((e) => was.has(e.id) && was.get(e.id) !== e.sha256).map((e) => e.id),
  };
};
