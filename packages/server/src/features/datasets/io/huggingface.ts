import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { asyncBufferFromUrl, parquetMetadataAsync, parquetReadObjects, parquetSchema } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { retrying } from "../helpers/retry.ts";
import { isDatasetId, LEADERBOARD } from "../../telemetry/index.ts";

/** Hugging Face's public APIs: the Hub lists datasets (metadata only), the datasets-server serves rows as JSON. Reading uses no account or token, so gated and private datasets are out of reach; exporting is `features/hub`. */
const HUB = process.env.HF_HUB_URL ?? "https://huggingface.co",
  ROWS = process.env.HF_ROWS_URL ?? "https://datasets-server.huggingface.co";
type Get = typeof fetch;

export interface HfDataset {
  id: string;
  license: string;
  downloads: number;
  likes: number;
  gated: boolean;
  languages: string[];
  url: string;
  /** jabuti runs that trained on it, on the popular list only */
  runs?: number;
}

const json = async <T>(get: Get, url: string): Promise<T> => {
  return retrying(async () => {
    const res = await get(url, { headers: { accept: "application/json" } });
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new Error(j.error ?? `Hugging Face answered HTTP ${res.status}`);
    return j as T;
  });
};

/** Search public datasets, most downloaded first. */
export const searchHf = async (query: string, o: { limit?: number; get?: Get } = {}): Promise<HfDataset[]> => {
  const u = new URL("/api/datasets", HUB);
  if (query.trim()) u.searchParams.set("search", query.trim());
  u.searchParams.set("sort", "downloads");
  u.searchParams.set("direction", "-1");
  u.searchParams.set("limit", String(Math.min(50, o.limit ?? 20)));
  const list = await json<HubDataset[]>(o.get ?? fetch, u.toString());
  return list.filter((d) => !d.private).map(toHit);
};

interface HubDataset {
  id: string;
  downloads?: number;
  likes?: number;
  gated?: boolean | string;
  private?: boolean;
  tags?: string[];
}
const toHit = (d: HubDataset): HfDataset => {
  const tag = (p: string) => (d.tags ?? []).filter((x) => x.startsWith(p)).map((x) => x.slice(p.length));
  return { id: d.id, license: tag("license:")[0] ?? "", downloads: d.downloads ?? 0, likes: d.likes ?? 0, gated: !!d.gated, languages: tag("language:"), url: `${HUB}/datasets/${d.id}` };
};

/** The "Most trained on" links of the board's front page, for a board that does not serve the list at /datasets. */
const fromPage = (html: string) => [...html.matchAll(/[?&;]dataset=([\w.%-]+)[^"]*">🤗 [^<]*· (\d+)<\/a>/g)].map((m) => ({ id: decodeURIComponent(m[1]!), runs: Number(m[2]) }));

/** The datasets jabuti users train on most, from the community leaderboard, with their Hub details. Empty when there is no leaderboard or it has none. */
export const popularHf = async (board = process.env.JABUTI_STATS_URL ?? LEADERBOARD, get: Get = fetch) => {
  if (!board) return [];
  // one try with a short wait: the list is a nicety, and the page falls back to the Hub's own
  const base = board.replace(/\/+$/, ""),
    wait = () => ({ signal: AbortSignal.timeout(5000) });
  const rows = (await get(`${base}/datasets`, wait())
    .then(async (r) => (r.ok ? r.json() : fromPage(await (await get(`${base}/`, wait())).text())))
    .catch(() => [])) as { id: unknown; runs: number }[];
  const hits = await Promise.all(
    (Array.isArray(rows) ? rows : []).slice(0, 20).map(async (r) => {
      // the board is another server: only a well-formed id goes into a Hub URL
      if (!isDatasetId(r.id) || !ID.test(r.id)) return null;
      const d = await json<HubDataset>(get, `${HUB}/api/datasets/${r.id}`).catch(() => null);
      return d && !d.private ? { ...toHit(d), runs: Number(r.runs) || 0 } : null;
    }),
  );
  return hits.filter((h) => h !== null);
};

export const ID = /^(?!\.)[\w.-]+(\/(?!\.)[\w.-]+)?$/; // no leading dot, so no ".." segments

export interface ParquetFile {
  url: string;
  filename: string;
  size: number;
}
export interface HfSplit {
  config: string;
  split: string;
  bytes: number;
  files: ParquetFile[];
}

/** The Parquet files of a dataset grouped by config and split, with their sizes. `partial` means Hugging Face converted only the first part of a very large dataset. */
export const hfInfo = async (id: string, get: Get = fetch) => {
  if (!ID.test(id)) throw new Error("dataset id looks like owner/name");
  const r = await json<{ parquet_files: (ParquetFile & { config: string; split: string })[]; partial?: boolean }>(get, `${ROWS}/parquet?dataset=${encodeURIComponent(id)}`);
  const by = new Map<string, HfSplit>();
  for (const f of r.parquet_files ?? []) {
    const k = `${f.config}/${f.split}`,
      s = by.get(k) ?? { config: f.config, split: f.split, bytes: 0, files: [] };
    s.files.push({ url: f.url, filename: f.filename, size: f.size });
    s.bytes += f.size;
    by.set(k, s);
  }
  if (!by.size) throw new Error("this dataset has no Parquet files (it may be gated, private or not yet converted)");
  return { partial: !!r.partial, splits: [...by.values()].map((s) => ({ ...s, files: s.files.sort((a, b) => a.filename.localeCompare(b.filename)) })) };
};

/** What the Hub shows about a dataset: its numbers and its card (README without the YAML header). */
export const hfCard = async (id: string, get: Get = fetch) => {
  if (!ID.test(id)) throw new Error("dataset id looks like owner/name");
  const meta = await json<HubDataset>(get, `${HUB}/api/datasets/${id}`),
    res = await get(`${HUB}/datasets/${id}/raw/main/README.md`).catch(() => undefined),
    readme = res?.ok ? (await res.text()).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim() : "";
  return { ...toHit(meta), id, readme: readme.slice(0, 20_000) };
};

/** The first rows of a streamed dataset, each cut short: a look at what training reads. */
export const hfSample = async (c: { dataset: string; config: string; split: string; column: string }, n = 8, o: StreamDeps = {}) => {
  const first = await hfRows(c, 0, o).next();
  return ((first.value as string[] | undefined) ?? []).slice(0, n).map((t: string) => (t.length > 1500 ? t.slice(0, 1500) + "…" : t));
};

/** One open Parquet file: its row groups and string columns, and a way to read one column of a row range. */
export interface OpenedFile {
  groups: [number, number][];
  textColumns: string[];
  read: (start: number, end: number, column: string) => Promise<unknown[]>;
}
export const openParquet = async (f: ParquetFile): Promise<OpenedFile> => {
  const file = await asyncBufferFromUrl({ url: f.url, byteLength: f.size }),
    metadata = await parquetMetadataAsync(file);
  let at = 0;
  const groups = metadata.row_groups.map((g) => [at, (at += Number(g.num_rows))] as [number, number]);
  const textColumns = parquetSchema(metadata)
    .children.filter((c) => c.children.length === 0 && c.element.type === "BYTE_ARRAY" && (c.element.converted_type === "UTF8" || c.element.logical_type?.type === "STRING"))
    .map((c) => c.element.name);
  return {
    groups,
    textColumns,
    read: async (start, end, column) => (await parquetReadObjects({ file, metadata, columns: [column], rowStart: start, rowEnd: end, compressors })).map((r) => r[column]),
  };
};

/** The column to read: the one asked for, else `text`, else the first text column. */
export const textColumn = (h: Pick<OpenedFile, "textColumns">, wanted: string | undefined, filename: string) => {
  const col = wanted || h.textColumns.find((c) => c === "text") || h.textColumns[0];
  if (!col) throw new Error("no text column found in " + filename);
  if (!h.textColumns.includes(col)) throw new Error(`column "${col}" is not a text column (text columns: ${h.textColumns.join(", ") || "none"})`);
  return col;
};

/** `wanted` is a column, or a template such as "Q: {question}\nA: {answer}" filled from several of them (instruction datasets). A typed "\n" is a line break. */
export const columnReader = (h: Pick<OpenedFile, "textColumns" | "read">, wanted: string | undefined, filename: string) => {
  if (!wanted?.includes("{")) {
    const column = textColumn(h, wanted, filename);
    return { column, read: (start: number, end: number) => h.read(start, end, column) };
  }
  const names = [...new Set([...wanted.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))];
  if (!names.length) throw new Error("the column template names no column: write it as {column}");
  for (const n of names) textColumn(h, n, filename);
  const template = wanted.replaceAll("\\n", "\n");
  return {
    column: wanted,
    read: async (start: number, end: number) => {
      const cols = await Promise.all(names.map((n) => h.read(start, end, n)));
      return cols[0]!.map((_, i) =>
        cols.every((c) => typeof c[i] === "string" && (c[i] as string).trim()) ? template.replace(/\{(\w+)\}/g, (_, n) => cols[names.indexOf(n)]![i] as string) : undefined,
      );
    },
  };
};

export interface StreamDeps {
  info?: typeof hfInfo;
  open?: typeof openParquet;
}
/** One pass over a split, up to 1000 rows at a time, without writing anything. `seed` picks where to start, so workers read different parts. */
export async function* hfRows(c: { dataset: string; config: string; split: string; column: string }, seed = 0, o: StreamDeps = {}): AsyncGenerator<string[]> {
  const info = await (o.info ?? hfInfo)(c.dataset),
    files = info.splits.find((s) => s.config === c.config && s.split === c.split)?.files;
  if (!files?.length) throw new Error(`${c.dataset} no longer has the split ${c.config}/${c.split}`);
  for (let k = 0; k < files.length; k++) {
    const f = files[(seed + k) % files.length]!,
      h = await retrying(() => (o.open ?? openParquet)(f)),
      rows = columnReader(h, c.column, f.filename);
    const slices = h.groups.flatMap(([s, e]) => Array.from({ length: Math.ceil((e - s) / 1000) }, (_, i) => [s + i * 1000, Math.min(e, s + (i + 1) * 1000)] as const));
    for (let i = 0; i < slices.length; i++) {
      const [start, end] = slices[(seed + i) % slices.length]!;
      yield (await retrying(() => rows.read(start, end))).filter((t): t is string => typeof t === "string" && !!t.trim());
    }
  }
}

/** Progress of one import, polled by the studio. `kind` is the import method; only "huggingface" reports per-file progress, the others just run until done. */
export interface HfJob {
  id: string;
  kind: "huggingface" | "scrape" | "text" | "git" | "openrouter" | "model";
  name: string;
  dataset: string;
  state: "queued" | "running" | "done" | "failed" | "cancelled";
  rows: number;
  shards: number;
  bytes: number;
  filesDone: number;
  filesTotal: number;
  column: string;
  error?: string;
  /** shown while a dropped connection is being retried */ note?: string;
  startedAt: number;
  cancel: boolean;
}

/** Copy a split's text column into <dir>/shard-NNNNN.txt files of about `shardChars` characters (documents separated by a blank line), reading one row group at a time so memory stays small. */
export const runImport = async (
  job: HfJob,
  o: { files: ParquetFile[]; dir: string; column?: string; maxRows?: number; shardChars?: number; open?: typeof openParquet; wait?: (ms: number) => Promise<unknown> },
) => {
  const open = o.open ?? openParquet,
    limit = o.maxRows && o.maxRows > 0 ? o.maxRows : Infinity,
    cap = o.shardChars ?? 4_000_000;
  mkdirSync(o.dir, { recursive: true });
  /** Network calls survive a dropped connection: they are retried with growing waits, and the job says so meanwhile. */
  const again = <T>(fn: () => Promise<T>) =>
    retrying(
      async () => {
        const r = await fn();
        job.note = undefined;
        return r;
      },
      {
        wait: o.wait,
        stop: () => job.cancel,
        onRetry: (e, n, t) => {
          job.note = `Connection problem (${String((e as Error).message ?? e).slice(0, 80)}). Retrying, attempt ${n + 1} of ${t}…`;
        },
      },
    );
  let buf: string[] = [],
    chars = 0;
  const flush = async () => {
    if (!buf.length) return;
    const text = buf.join("\n\n");
    buf = [];
    chars = 0;
    await Bun.write(join(o.dir, `shard-${String(++job.shards).padStart(5, "0")}.txt`), text);
    job.bytes += Buffer.byteLength(text);
  };
  try {
    outer: for (const f of o.files) {
      const h = await again(() => open(f)),
        rows = columnReader(h, o.column || job.column, f.filename);
      job.column = rows.column;
      // many small row groups cost one round trip each: read them in batches of up to 20k rows (hyparquet fetches a batch's groups in parallel)
      const batches: [number, number][] = [];
      for (const [s, e] of h.groups) {
        const last = batches[batches.length - 1];
        if (last && e - last[0] <= 20_000) last[1] = e;
        else batches.push([s, e]);
      }
      for (const [start, end] of batches) {
        if (job.cancel) break outer;
        for (const t of await again(() => rows.read(start, end))) {
          if (job.rows >= limit) break outer;
          if (typeof t !== "string" || !t.trim()) continue;
          buf.push(t);
          chars += t.length;
          job.rows++;
          if (chars >= cap) await flush();
        }
      }
      job.filesDone++;
    }
    await flush();
    job.state = job.cancel ? "cancelled" : "done";
  } catch (e) {
    await flush().catch(() => {});
    job.state = "failed";
    job.error = String((e as Error).message ?? e);
  }
  return job;
};
