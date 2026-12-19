import { sha256 } from "../../governance/index.ts";
import { joinHeaders } from "../../auth/index.ts";
import { allChunks, isComplete, type Manifest, readManifest, materialize, size } from "../domain/manifest.ts";
import type { ChunkStore } from "../io/store.ts";

export interface Progress {
  done: number;
  total: number;
  bytes: number;
  fromPeer: Record<string, number>;
}

const shuffle = <T>(a: T[]) =>
  a
    .map((x) => [Math.random(), x] as const)
    .sort((p, q) => p[0] - q[0])
    .map(([, x]) => x);
const getBytes = async (url: string) => {
  const r = await fetch(url, { headers: joinHeaders(), signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
};

/** Fetch every missing chunk of `ref` from whichever peers hold it. Rarest chunks first, several in flight, every chunk verified by hash; a bad or failing peer is skipped. */
export const fetchRef = async (
  store: ChunkStore,
  ref: string,
  peers: string[],
  o: { concurrency?: number; onProgress?: (p: Progress) => void } = {},
): Promise<{ manifest: Manifest; progress: Progress }> => {
  let manifest = await readManifest(store, ref);
  for (const p of peers) {
    if (manifest) break;
    try {
      const b = await getBytes(`${p}/refs/${ref}`);
      if (sha256(b) === ref) {
        await store.put(b);
        manifest = await readManifest(store, ref);
      }
    } catch {
      /* try next peer */
    }
  }
  if (!manifest) throw new Error(`no peer has manifest ${ref.slice(0, 12)}`);

  const need: string[] = [];
  for (const h of allChunks(manifest)) if (!(await store.has(h))) need.push(h);
  const holders = new Map<string, string[]>(need.map((h) => [h, []]));
  await Promise.all(
    peers.map(async (p) => {
      try {
        const r = await fetch(`${p}/chunks/have`, { method: "POST", headers: joinHeaders(), body: JSON.stringify({ hashes: need }), signal: AbortSignal.timeout(10_000) });
        for (const h of ((await r.json()) as { have: string[] }).have) holders.get(h)?.push(p);
      } catch {
        /* unreachable peer holds nothing for us */
      }
    }),
  );
  const missing = need.filter((h) => !holders.get(h)!.length);
  if (missing.length) throw new Error(`${missing.length} chunk(s) not available from any peer`);

  const progress: Progress = { done: 0, total: need.length, bytes: 0, fromPeer: {} };
  const queue = [...need].sort((a, b) => holders.get(a)!.length - holders.get(b)!.length); // rarest first
  const worker = async () => {
    for (let h = queue.shift(); h; h = queue.shift()) {
      let ok = false;
      for (const p of shuffle(holders.get(h)!)) {
        try {
          const b = await getBytes(`${p}/chunks/${h}`);
          await store.putVerified(h, b);
          progress.bytes += b.length;
          progress.fromPeer[p] = (progress.fromPeer[p] ?? 0) + b.length;
          ok = true;
          break;
        } catch {
          /* corrupt or failing peer: try another holder */
        }
      }
      if (!ok) throw new Error(`could not fetch chunk ${h.slice(0, 12)} from any holder`);
      progress.done++;
      o.onProgress?.({ ...progress });
    }
  };
  await Promise.all(Array.from({ length: Math.min(o.concurrency ?? 4, Math.max(1, need.length)) }, worker));
  return { manifest, progress };
};

/** Make sure `ref` is on disk under `dest` (fetching what is missing). Returns the folder; a single-file bundle's file is `join(dest, name)`. */
export const ensureRef = async (store: ChunkStore, ref: string, peers: string[], dest: string) => {
  const m = await readManifest(store, ref);
  const manifest = m && (await isComplete(store, m)) ? m : (await fetchRef(store, ref, peers)).manifest;
  await materialize(store, manifest, dest);
  return { dest, manifest };
};

export { size };
