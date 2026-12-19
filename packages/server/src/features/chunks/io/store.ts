import { mkdirSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { sha256 } from "../../governance/index.ts";

/** Chunks live on disk under their own sha256, so anything fetched can be verified and nothing is stored twice. */
export class ChunkStore {
  constructor(readonly dir: string) {
    mkdirSync(dir, { recursive: true });
  }
  private path = (h: string) => join(this.dir, h);
  has = (h: string) => Bun.file(this.path(h)).exists();
  async get(h: string): Promise<Uint8Array | null> {
    const f = Bun.file(this.path(h));
    return (await f.exists()) ? new Uint8Array(await f.arrayBuffer()) : null;
  }
  /** Store bytes, return their hash. Atomic (tmp + rename), so concurrent writers and readers never see half a chunk. */
  async put(bytes: Uint8Array) {
    const h = sha256(bytes);
    if (!(await this.has(h))) {
      const tmp = `${this.path(h)}.${crypto.randomUUID().slice(0, 8)}.tmp`;
      await Bun.write(tmp, bytes);
      renameSync(tmp, this.path(h));
    }
    return h;
  }
  /** Store bytes that must hash to `h` (anything from a peer). */
  async putVerified(h: string, bytes: Uint8Array) {
    if (sha256(bytes) !== h) throw new Error(`chunk ${h.slice(0, 12)} failed verification`);
    await this.put(bytes);
  }
  list = () => readdirSync(this.dir).filter((f) => /^[0-9a-f]{64}$/.test(f));
}
