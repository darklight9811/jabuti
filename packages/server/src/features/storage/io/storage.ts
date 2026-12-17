/**
 * Storage module — S3-compatible object storage at the project root.
 *
 * All custom data (training data, datasets, customization, generated data)
 * is stored here. Objects are identified by key (path-like string, e.g.
 * "datasets/my-data.jsonl").
 *
 * Usage:
 *   - Put: POST /api/storage/put?key=<key>&data=<base64>
 *   - Get: GET  /api/storage/get?key=<key>
 *   - List:    GET /api/storage
 *   - Delete:  DELETE /api/storage/del?key=<key>
 */

import { mkdirSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import * as crypto from "node:crypto";
import { sha256 } from "../../governance/index.ts";

/** Root of the storage directory: <project root>/storage */
export const STORAGE_ROOT = join(process.cwd(), "storage");

/** One stored object: its key, bytes and sha256 (the identity of the bytes). */
export interface StoredObject {
  key: string;
  data: Uint8Array;
  hash: string;
}

export class Storage {
  private dir: string;

  /** Absolute path of `key`; keys that escape the storage dir ("../x", absolute paths) are rejected. */
  private path(key: string): string {
    const p = resolve(this.dir, key);
    if (!key || !p.startsWith(resolve(this.dir) + sep)) throw new Error(`invalid key: ${key}`);
    return p;
  }

  constructor(dir: string) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true }); // create if missing
  }

  /** Store bytes under `key` (idempotent: same bytes never stored twice). */
  async put(key: string, data: Uint8Array): Promise<StoredObject> {
    const path = this.path(key);
    await mkdirSync(dirname(path), { recursive: true });
    // atomic write: tmp + rename, so readers never see a half-written file
    const tmp = `${path}.${crypto.randomUUID().slice(0, 8)}.tmp`;
    await Bun.write(tmp, data);
    const { renameSync } = await import("node:fs");
    renameSync(tmp, path);
    const h = sha256(data);
    return { key, data, hash: h };
  }

  /** Read the bytes of the object stored under `key`, or null. */
  async get(key: string): Promise<Uint8Array | null> {
    const p = this.path(key);
    const f = Bun.file(p);
    if (!(await f.exists())) return null;
    return new Uint8Array(await f.arrayBuffer());
  }

  /** Does an object exist under `key`? */
  async has(key: string): Promise<boolean> {
    return (await Bun.file(this.path(key)).exists());
  }

  /** Delete the object under `key`, if present. */
  async delete(key: string): Promise<void> {
    if (await this.has(key)) await Bun.file(this.path(key)).delete();
  }

  /** Recursively list all object keys, sorted. */
  async list(): Promise<string[]> {
    const out: string[] = [];
    const walk = (dir: string, prefix: string) => {
      try {
        const items = readdirSync(dir);
        for (const item of items) {
          const full = join(dir, item);
          const stat = statSync(full);
          if (stat.isDirectory()) {
            walk(full, prefix + item + "/");
          } else {
            out.push(prefix + item);
          }
        }
      } catch {
        // ignore missing/empty dirs
      }
    };
    walk(this.dir, "");
    return out.sort();
  }

  /** Is there any object stored? */
  async isEmpty(): Promise<boolean> {
    const keys = await this.list();
    return keys.length === 0;
  }
}

export const storage = new Storage(STORAGE_ROOT);
export default Storage;
