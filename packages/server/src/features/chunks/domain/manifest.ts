import { mkdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { sha256 } from "../../governance/index.ts";
import type { ChunkStore } from "../io/store.ts";

export type Kind = "base" | "adapter" | "dataset" | "file";
export interface FileEntry {
  path: string;
  size: number;
  chunks: string[];
}
/** The ref of a bundle is the sha256 of this manifest's JSON, so one hash pins every byte of every file. */
export interface Manifest {
  name: string;
  kind: Kind;
  chunkSize: number;
  files: FileEntry[];
}

export const CHUNK = 1 << 20;
export const size = (m: Manifest) => m.files.reduce((n, f) => n + f.size, 0);
export const allChunks = (m: Manifest) => [...new Set(m.files.flatMap((f) => f.chunks))];

const walk = (dir: string) => [...new Bun.Glob("**/*").scanSync({ cwd: dir, onlyFiles: true })].sort();

/** Add a file or a folder to the store; returns its ref. */
export const addPath = async (store: ChunkStore, path: string, name: string, kind: Kind, chunkSize = CHUNK) => {
  const isDir = statSync(path).isDirectory(),
    files = isDir ? walk(path).map((f) => ({ rel: f.replaceAll("\\", "/"), abs: join(path, f) })) : [{ rel: name, abs: path }];
  const entries: FileEntry[] = [];
  for (const f of files) {
    const bytes = new Uint8Array(await Bun.file(f.abs).arrayBuffer()),
      chunks: string[] = [];
    for (let o = 0; o < bytes.length; o += chunkSize) chunks.push(await store.put(bytes.subarray(o, o + chunkSize)));
    entries.push({ path: f.rel, size: bytes.length, chunks });
  }
  const manifest: Manifest = { name, kind, chunkSize, files: entries };
  return { ref: await store.put(new TextEncoder().encode(JSON.stringify(manifest))), manifest };
};

export const readManifest = async (store: ChunkStore, ref: string): Promise<Manifest | null> => {
  const b = await store.get(ref);
  return b && sha256(b) === ref ? (JSON.parse(new TextDecoder().decode(b)) as Manifest) : null;
};

export const isComplete = async (store: ChunkStore, m: Manifest) => (await Promise.all(allChunks(m).map((h) => store.has(h)))).every(Boolean);

/** Write the bundle's files under `dest`. Every chunk must already be in the store. */
export const materialize = async (store: ChunkStore, m: Manifest, dest: string) => {
  for (const f of m.files) {
    const out = join(dest, f.path);
    if (relative(dest, out).startsWith("..")) throw new Error(`unsafe path in manifest: ${f.path}`); // a hostile manifest must not escape dest
    mkdirSync(dirname(out), { recursive: true });
    const parts: Uint8Array[] = [];
    for (const h of f.chunks)
      parts.push(
        (await store.get(h)) ??
          (() => {
            throw new Error(`missing chunk ${h.slice(0, 12)}`);
          })(),
      );
    await Bun.write(out, new Blob(parts as BlobPart[]));
  }
  return dest;
};
