export { ChunkStore } from "./io/store.ts";
export { addPath, readManifest, isComplete, materialize, allChunks, size, CHUNK, type Manifest, type Kind, type FileEntry } from "./domain/manifest.ts";
export { fetchRef, ensureRef, type Progress } from "./app/swarm.ts";
export { chunkRoutes } from "./io/serve.ts";

import { join } from "node:path";
import { ChunkStore as _Store } from "./io/store.ts";
import { ensureRef as _ensure } from "./app/swarm.ts";
/** Where a worker keeps fetched chunks and materialized bundles (override with JABUTI_CHUNKS / JABUTI_CACHE). */
export const workerStore = () => new _Store(process.env.JABUTI_CHUNKS ?? "data/chunks");
const cacheDir = () => process.env.JABUTI_CACHE ?? "data/cache";
/** Folder holding the bundle `ref`, fetching from `peers` if needed. */
export const refDir = async (ref: string, peers: string[]) => (await _ensure(workerStore(), ref, peers, join(cacheDir(), ref.slice(0, 16)))).dest;
/** Path of the first file of the bundle (checkpoints and adapters are single-file bundles). */
export const refFile = async (ref: string, peers: string[]) => {
  const { dest, manifest } = await _ensure(workerStore(), ref, peers, join(cacheDir(), ref.slice(0, 16)));
  return join(dest, manifest.files[0]!.path);
};
