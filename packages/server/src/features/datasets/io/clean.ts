import { join } from "node:path";
import { filterPairs, loadPairs, pairTexts } from "../../bilingual/index.ts";
import { scanRedact, sha256 } from "../../governance/index.ts";
import type { SourceConfig } from "../domain/source.ts";
import { openSource } from "./sources.ts";

/** Write a copy of a folder or parallel source into `dir` with its rules (deletion list, PII, dedup) applied to the bytes, so the files can be handed out.
 *  The originals are not touched. */
export const cleanCopy = async (c: Extract<SourceConfig, { kind: "folder" | "parallel" }>, dir: string) => {
  if (c.kind === "folder") {
    for await (const s of openSource(c).samples()) await Bun.write(join(dir, s.id.slice(c.id.length + 1)), s.raw as string | Uint8Array);
    return;
  }
  // pairs stay pairs: the reader needs the jsonl, not the tagged training text
  const lines: string[] = [];
  for (const p of filterPairs(await loadPairs(c.path), { license: c.license, origin: c.origin }).kept) {
    if (pairTexts(p, c.direction).some((t) => c.exclude?.includes(sha256(t)))) continue;
    const off = !c.pii || c.pii === "off",
      pt = off ? { n: 0, text: p.pt } : scanRedact(p.pt),
      en = off ? { n: 0, text: p.en } : scanRedact(p.en);
    if (c.pii === "drop" && pt.n + en.n) continue;
    lines.push(JSON.stringify({ ...p, pt: pt.text, en: en.text }));
  }
  await Bun.write(join(dir, "pairs.jsonl"), lines.join("\n"));
};
