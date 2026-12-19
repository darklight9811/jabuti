import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addPath, type ChunkStore } from "../../chunks/index.ts";
import type { GPT } from "../../model/index.ts";
import { saveCheckpoint } from "../../training/index.ts";

/** A checkpoint ref (content hash in the chunk store): the ref's bytes are self-verifying via the chunk store. */
export interface PublishedCheckpoint {
  ref: string;
  step: number;
  publisher: string;
  at: number;
}

export const publishCheckpoint = async (store: ChunkStore, publisher: string, model: GPT, step: number, meta: Record<string, unknown> = {}): Promise<PublishedCheckpoint> => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-pub-")),
    name = `swarm-${step}.ckpt`;
  await saveCheckpoint(join(dir, name), model, step, meta);
  const { ref } = await addPath(store, join(dir, name), name, "base");
  return { ref, step, publisher, at: Date.now() };
};
