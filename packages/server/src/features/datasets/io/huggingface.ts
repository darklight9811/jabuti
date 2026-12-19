import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { asyncBufferFromUrl, parquetMetadataAsync, parquetReadObjects, parquetSchema } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { retrying } from "../helpers/retry.ts";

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
  const list = await json<{ id: string; downloads?: number; likes?: number; gated?: boolean | string; private?: boolean; tags?: string[] }[]>(o.get ?? fetch, u.toString());
  const tag = (t: string[], p: string) => t.filter((x) => x.startsWith(p)).map((x) => x.slice(p.length));
  return list
    .filter((d) => !d.private)
    .map((d) => ({
      id: d.id,
      license: tag(d.tags ?? [], "license:")[0] ?? "",
      downloads: d.downloads ?? 0,
      likes: d.likes ?? 0,
      gated: !!d.gated,
      languages: tag(d.tags ?? [], "language:"),
      url: `${HUB}/datasets/${d.id}`,
    }));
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
      col = textColumn(h, c.column, f.filename);
    const slices = h.groups.flatMap(([s, e]) => Array.from({ length: Math.ceil((e - s) / 1000) }, (_, i) => [s + i * 1000, Math.min(e, s + (i + 1) * 1000)] as const));
    for (let i = 0; i < slices.length; i++) {
      const [start, end] = slices[(seed + i) % slices.length]!;
      yield (await retrying(() => h.read(start, end, col))).filter((t): t is string => typeof t === "string" && !!t.trim());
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
        col = textColumn(h, o.column || job.column, f.filename);
      job.column = col;
      // many small row groups cost one round trip each: read them in batches of up to 20k rows (hyparquet fetches a batch's groups in parallel)
      const batches: [number, number][] = [];
      for (const [s, e] of h.groups) {
        const last = batches[batches.length - 1];
        if (last && e - last[0] <= 20_000) last[1] = e;
        else batches.push([s, e]);
      }
      for (const [start, end] of batches) {
        if (job.cancel) break outer;
        for (const t of await again(() => h.read(start, end, col))) {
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
