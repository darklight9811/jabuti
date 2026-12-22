import { join } from "node:path";
import { vec } from "../../native/vec.ts";
import { refDir } from "../../chunks/index.ts";
import { filterPairs, loadPairs, pairTexts } from "../../bilingual/index.ts";
import { scanRedact, sha256 } from "../../governance/index.ts";
import { nearSeen } from "../helpers/near.ts";
import { fromGit } from "../app/generate.ts";
import { hfRows } from "./huggingface.ts";
import { runCode } from "./synthetic.ts";
import type { DataSource, Sample, SourceConfig } from "../domain/source.ts";

/** Deletion list and PII policy, applied on the way out of every source. Hashes are of the original bytes. */
const govern = (c: SourceConfig, s: Sample): Sample | null => {
  if (c.exclude?.length && c.exclude.includes(sha256(s.raw as string | Uint8Array))) return null;
  if (typeof s.raw === "string" && c.pii && c.pii !== "off") {
    const r = scanRedact(s.raw);
    if (r.n) return c.pii === "drop" ? null : { ...s, raw: r.text };
  }
  return s;
};

const EXT: Record<string, RegExp> = { image: /\.(png|jpe?g|webp|gif|bmp)$/i, audio: /\.(wav|mp3|flac|ogg|opus|m4a|aac)$/i, video: /\.(mp4|webm|mkv|mov|avi)$/i };
export const norm = (p: string) => p.toLowerCase().replace(/\s+/g, " ").trim();

/** A source's rules (deletion list, PII, dedup) as one filter over its samples; dedup remembers what this filter has already seen. */
export const cleaner = (c: SourceConfig) => {
  const seen = new Set<string>(),
    near = c.nearDedup ? nearSeen(c.nearDedup) : undefined,
    fast = c.dedup ? vec()?.dedup() : undefined,
    uniq = (s: Sample | null): Sample | null => {
      if (!s || !(c.dedup || near) || typeof s.raw !== "string") return s;
      let raw = s.raw;
      if (fast) {
        const r = fast(raw);
        if (r === null) return null;
        raw = r;
      } // the same pass in Rust (native/src/dedup.rs)
      else if (c.dedup) {
        const kept = raw.split(/\n\s*\n/).filter((p) => {
          const k = norm(p);
          if (!k) return true;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
        if (!kept.length) return null;
        raw = kept.join("\n\n");
      }
      if (near) {
        const kept = raw.split(/\n\s*\n/).filter((p) => !near(p));
        if (!kept.length) return null;
        raw = kept.join("\n\n");
      }
      return { ...s, raw };
    };
  return (s: Sample) => uniq(govern(c, s));
};

/** What `samples()` gives of a streamed dataset (inspecting, tokenizer training, cards): a preview, never the whole split. Training reads it through `streamTokens`. */
const PREVIEW_CHARS = 4_000_000;

/** Benchmark folders (evals/…) are held out: they must never feed a training mixture (contamination, and the safety items are sensitive). */
const guard = (c: SourceConfig) => {
  if ("path" in c && /(^|[\\/])evals([\\/]|$)/i.test(c.path)) throw new Error(`source ${c.id}: ${c.path} is an evaluation folder and cannot be used for training`);
};
export const openSource = (c: SourceConfig): DataSource => (
  guard(c),
  {
    id: c.id,
    modality: c.modality,
    async *samples() {
      const clean = cleaner(c);
      if (c.kind === "parallel") {
        const { kept } = filterPairs(await loadPairs(c.path), { license: c.license, origin: c.origin });
        for (const p of kept)
          for (const [i, t] of pairTexts(p, c.direction).entries()) {
            const g = clean({ id: `${c.id}:pair:${p.id}:${i}`, modality: "text", raw: t });
            if (g) yield g;
          }
        return;
      }
      if (c.kind === "inline") {
        const g = clean({ id: c.id, modality: "text", raw: c.text });
        if (g) yield g;
        return;
      }
      if (c.kind === "synthetic") {
        let i = 0;
        for await (const raw of runCode(c.code, c.count)) {
          const g = raw ? clean({ id: `${c.id}:${i++}`, modality: "text", raw }) : null;
          if (g) yield g;
        }
        return;
      }
      if (c.kind === "git") {
        for (const f of await fromGit(c.url)) {
          const g = clean({ id: `${c.id}:${f.path}`, modality: "text", raw: f.text });
          if (g) yield g;
        }
        return;
      }
      if (c.kind === "huggingface") {
        let row = 0,
          chars = 0;
        for await (const rows of hfRows(c))
          for (const raw of rows) {
            const g = clean({ id: `${c.id}:${row++}`, modality: "text", raw });
            if (g) yield g;
            if ((chars += raw.length) >= PREVIEW_CHARS) return;
          }
        return;
      }
      const dir = c.kind === "ref" ? await refDir(c.ref, c.peers) : c.path;
      const files = [...new Bun.Glob("**/*").scanSync({ cwd: dir, onlyFiles: true })].sort();
      for (const f of files) {
        if (EXT[c.modality] && !EXT[c.modality]!.test(f)) continue; // a media folder may hold labels and other files
        const file = Bun.file(join(dir, f));
        const g = clean({ id: `${c.id}:${f}`, modality: c.modality, raw: c.modality === "text" ? await file.text() : new Uint8Array(await file.arrayBuffer()) });
        if (g) yield g;
      }
    },
  }
);
