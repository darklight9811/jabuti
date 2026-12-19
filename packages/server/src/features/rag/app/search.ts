import { openSource } from "../../datasets/io/sources.ts";
import type { SourceConfig } from "../../datasets/domain/source.ts";

/** Keyword search (BM25) over text datasets: the retrieval half of RAG, with no embedding model needed. */
export interface Hit {
  source: string;
  file: string;
  text: string;
  score: number;
}
interface Chunk {
  source: string;
  file: string;
  text: string;
  tf: Map<string, number>;
  len: number;
}
interface Index {
  at: number;
  chunks: Chunk[];
  df: Map<string, number>;
  avg: number;
}

const MAX_CHARS = 20_000_000,
  CHUNK = 800,
  TTL = 60_000; // ponytail: first 20 MB per dataset, rebuilt after a minute; use an on-disk index for big corpora
const words = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .match(/\p{L}[\p{L}\p{N}]*/gu) ?? [];
const cache = new Map<string, Index>();

export const chunkText = (text: string) => {
  const out: string[] = [];
  let cur = "";
  for (const p of text.split(/\n\s*\n/)) {
    const t = p.trim();
    if (!t) continue;
    if (cur && cur.length + t.length > CHUNK) {
      out.push(cur);
      cur = "";
    }
    cur = cur ? `${cur}\n\n${t}` : t;
    while (cur.length > CHUNK * 1.5) {
      out.push(cur.slice(0, CHUNK));
      cur = cur.slice(CHUNK);
    }
  }
  if (cur) out.push(cur);
  return out;
};

const build = async (c: SourceConfig): Promise<Index> => {
  const chunks: Chunk[] = [];
  let chars = 0;
  scan: for await (const s of openSource(c).samples()) {
    if (typeof s.raw !== "string") continue;
    for (const text of chunkText(s.raw)) {
      const w = words(text),
        tf = new Map<string, number>();
      for (const t of w) tf.set(t, (tf.get(t) ?? 0) + 1);
      chunks.push({ source: c.id, file: s.id.slice(c.id.length + 1), text, tf, len: w.length });
      if ((chars += text.length) > MAX_CHARS) break scan;
    }
  }
  const df = new Map<string, number>();
  for (const k of chunks) for (const t of k.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  return { at: Date.now(), chunks, df, avg: chunks.reduce((n, k) => n + k.len, 0) / (chunks.length || 1) };
};

export const searchSources = async (sources: SourceConfig[], query: string, k = 3): Promise<Hit[]> => {
  const q = [...new Set(words(query))];
  if (!q.length) return [];
  const hits: Hit[] = [];
  for (const c of sources.filter((s) => s.modality === "text")) {
    let ix = cache.get(c.id);
    if (!ix || Date.now() - ix.at > TTL) cache.set(c.id, (ix = await build(c)));
    const N = ix.chunks.length;
    for (const ch of ix.chunks) {
      let score = 0;
      for (const t of q) {
        const f = ch.tf.get(t);
        if (!f) continue;
        const n = ix.df.get(t)!;
        score += Math.log(1 + (N - n + 0.5) / (n + 0.5)) * ((f * 2.5) / (f + 1.5 * (0.25 + 0.75 * (ch.len / ix.avg))));
      }
      if (score > 0) hits.push({ source: ch.source, file: ch.file, text: ch.text, score });
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, Math.max(1, Math.min(10, k)));
};
