import { join } from "node:path";
import { redact, scanText, sha256 } from "../governance/index.ts";
import type { DataSource, Sample, SourceConfig } from "./source.ts";

/** Deletion list and PII policy, applied on the way out of every source. Hashes are of the original bytes. */
const govern = (c: SourceConfig, s: Sample): Sample | null => {
  if (c.exclude?.length && c.exclude.includes(sha256(s.raw as string | Uint8Array))) return null;
  if (typeof s.raw === "string" && c.pii && c.pii !== "off") {
    const found = scanText(s.raw);
    if (found.length) return c.pii === "drop" ? null : { ...s, raw: redact(s.raw, found) };
  }
  return s;
};

export const openSource = (c: SourceConfig): DataSource => ({
  id: c.id,
  modality: c.modality,
  async *samples() {
    if (c.kind === "inline") { const g = govern(c, { id: c.id, modality: "text", raw: c.text }); if (g) yield g; return; }
    const files = [...new Bun.Glob("**/*").scanSync({ cwd: c.path, onlyFiles: true })].sort();
    for (const f of files) {
      const file = Bun.file(join(c.path, f));
      const g = govern(c, { id: `${c.id}:${f}`, modality: c.modality, raw: c.modality === "text" ? await file.text() : new Uint8Array(await file.arrayBuffer()) });
      if (g) yield g;
    }
  },
});
