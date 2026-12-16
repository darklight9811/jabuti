import { join } from "node:path";
import type { DataSource, SourceConfig } from "./source.ts";

export const openSource = (c: SourceConfig): DataSource => ({
  id: c.id,
  modality: c.modality,
  async *samples() {
    if (c.kind === "inline") return yield { id: c.id, modality: "text", raw: c.text };
    const files = [...new Bun.Glob("**/*").scanSync({ cwd: c.path, onlyFiles: true })].sort();
    for (const f of files) {
      const file = Bun.file(join(c.path, f));
      yield { id: `${c.id}:${f}`, modality: c.modality, raw: c.modality === "text" ? await file.text() : new Uint8Array(await file.arrayBuffer()) };
    }
  },
});
