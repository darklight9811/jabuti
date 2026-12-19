import { sha256 } from "../helpers/hash.ts";

export interface Entry {
  id: string;
  sha256: string;
  bytes: number;
}
export interface Manifest {
  source: string;
  license: string;
  origin: string;
  at: number;
  entries: Entry[];
  root: string;
  /** `id` of the previous manifest of this source ("" for the first): the records form a hash chain, so history cannot be rewritten without breaking every later `id` */
  prev: string;
  /** hash of this record: source, licence, origin, time, entries root and `prev` */
  id: string;
}

const rootOf = (entries: Entry[]) => sha256(entries.map((e) => `${e.id}:${e.sha256}`).join("\n"));

export const entryOf = (id: string, raw: string | Uint8Array): Entry => ({ id, sha256: sha256(raw), bytes: typeof raw === "string" ? Buffer.byteLength(raw) : raw.length });

/** Hash every sample: one entry each, and a root over all of them. */
const idOf = (m: Omit<Manifest, "id" | "entries">) => sha256(JSON.stringify([m.source, m.license, m.origin, m.at, m.root, m.prev]));

export const buildManifest = async (source: string, license: string, origin: string, samples: AsyncIterable<{ id: string; raw: unknown }>, prev?: Manifest): Promise<Manifest> => {
  const entries: Entry[] = [];
  for await (const s of samples) entries.push(entryOf(s.id, s.raw as string | Uint8Array));
  const m = { source, license, origin, root: rootOf(entries), at: Date.now(), entries, prev: prev?.id ?? "" };
  return { ...m, id: idOf(m) };
};

/** The root still matches the entries (nothing was edited in the file). */
export const verifyManifest = (m: Manifest) => rootOf(m.entries) === m.root && (m.id === undefined || idOf(m) === m.id); // manifests built before the chain existed have no id

/** A history (oldest first) is intact when every record verifies and points at the one before it. */
export const verifyChain = (ms: Pick<Manifest, "source" | "license" | "origin" | "at" | "root" | "prev" | "id">[]) => ms.every((m, i) => idOf(m) === m.id && m.prev === (i ? ms[i - 1]!.id : ""));

/** What changed on disk since the manifest was built. */
export const drift = (m: Manifest, current: Entry[]) => {
  const was = new Map(m.entries.map((e) => [e.id, e.sha256])),
    now = new Map(current.map((e) => [e.id, e.sha256]));
  return {
    added: current.filter((e) => !was.has(e.id)).map((e) => e.id),
    removed: m.entries.filter((e) => !now.has(e.id)).map((e) => e.id),
    modified: current.filter((e) => was.has(e.id) && was.get(e.id) !== e.sha256).map((e) => e.id),
  };
};
