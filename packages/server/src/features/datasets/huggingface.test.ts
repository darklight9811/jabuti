import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hfInfo, runImport, searchHf, type HfJob, type OpenedFile } from "./io/huggingface.ts";

const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const job = (): HfJob => ({
  id: "j",
  kind: "huggingface",
  name: "n",
  dataset: "o/n",
  state: "running",
  rows: 0,
  shards: 0,
  bytes: 0,
  filesDone: 0,
  filesTotal: 2,
  column: "",
  startedAt: 0,
  cancel: false,
});
// two files of 5 rows each, in row groups of 2/3; every 3rd row empty
const fake = (async (): Promise<OpenedFile> => ({
  groups: [
    [0, 2],
    [2, 5],
  ],
  textColumns: ["body", "id"],
  read: async (s, e) => Array.from({ length: e - s }, (_, i) => ((s + i) % 3 === 2 ? "  " : `doc${s + i}`)),
})) as never;
const files = [
  { url: "u1", filename: "0.parquet", size: 1 },
  { url: "u2", filename: "1.parquet", size: 1 },
];

test("search keeps public datasets with their licence and gated flag", async () => {
  const get = (async (u: string) => {
    expect(u).toContain("search=portugues");
    return reply([
      { id: "a/b", downloads: 9, tags: ["license:mit", "language:pt"] },
      { id: "x/p", private: true },
      { id: "g/g", gated: "auto", tags: [] },
    ]);
  }) as unknown as typeof fetch;
  const r = await searchHf("portugues", { get });
  expect(r.map((d) => d.id)).toEqual(["a/b", "g/g"]);
  expect(r[0]).toMatchObject({ license: "mit", languages: ["pt"], gated: false });
  expect(r[1]!.gated).toBe(true);
});

test("info groups parquet files per split with sizes and rejects odd ids", async () => {
  const get = (async () =>
    reply({
      partial: true,
      parquet_files: [
        { config: "c", split: "train", url: "b", filename: "1.parquet", size: 5 },
        { config: "c", split: "train", url: "a", filename: "0.parquet", size: 7 },
        { config: "c", split: "test", url: "t", filename: "0.parquet", size: 1 },
      ],
    })) as unknown as typeof fetch;
  const r = await hfInfo("o/n", get);
  expect(r.partial).toBe(true);
  expect(r.splits.find((s) => s.split === "train")).toMatchObject({ bytes: 12 });
  expect(r.splits.find((s) => s.split === "train")!.files[0]!.filename).toBe("0.parquet");
  await expect(hfInfo("../x", get)).rejects.toThrow("owner/name");
});

const run = async (o: Partial<Parameters<typeof runImport>[1]> = {}, j = job()) => {
  const dir = join(mkdtempSync(join(tmpdir(), "hf-")), "ds");
  await runImport(j, { files, dir, open: fake, ...o });
  return { j, dir, shards: () => readdirSync(dir).sort() };
};

test("import writes sharded files, skips blank rows, picks the first text column", async () => {
  const { j, dir, shards } = await run({ shardChars: 12 });
  expect(j.error).toBeUndefined();
  expect(j.state).toBe("done");
  expect(j.column).toBe("body");
  expect(j.rows).toBe(8); // 4 non-blank rows in each of 2 files
  expect(shards()).toEqual(["shard-00001.txt", "shard-00002.txt", "shard-00003.txt"]);
  expect(readFileSync(join(dir, "shard-00001.txt"), "utf8")).toBe("doc0\n\ndoc1\n\ndoc3");
  expect(j.filesDone).toBe(2);
  expect(j.bytes).toBeGreaterThan(0);
});

test("a row limit stops early; cancel keeps what was written; a bad column fails clearly", async () => {
  expect((await run({ maxRows: 3 })).j.rows).toBe(3);
  const c = job();
  c.cancel = true;
  const r = await run({}, c);
  expect(r.j.state).toBe("cancelled");
  expect(r.j.rows).toBe(0);
  const bad = await run({ column: "nope" });
  expect(bad.j.state).toBe("failed");
  expect(bad.j.error).toContain("not a text column");
});

test("a dropped connection is retried with waits, not fatal; other errors are not retried", async () => {
  const { retrying, transient } = await import("./helpers/retry.ts");
  expect(transient(new Error("ECONNRESET: The socket connection was closed unexpectedly"))).toBe(true);
  expect(transient(new Error("Hugging Face answered HTTP 503"))).toBe(true);
  expect(transient(new Error("no such config or split"))).toBe(false);
  const waits: number[] = [];
  let n = 0;
  expect(
    await retrying(
      async () => {
        if (++n < 3) throw new Error("ECONNRESET");
        return "ok";
      },
      { wait: async (ms) => void waits.push(ms) },
    ),
  ).toBe("ok");
  expect(waits).toEqual([1000, 2000]);
  let m = 0;
  await expect(
    retrying(
      async () => {
        m++;
        throw new Error("column x is not a text column");
      },
      { wait: async () => {} },
    ),
  ).rejects.toThrow("not a text column");
  expect(m).toBe(1);
});

test("runImport survives connection drops while reading and finishes with the same rows", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hf-retry-")),
    j = job();
  let drops = 0;
  const flaky = (async (): Promise<OpenedFile> => ({
    groups: [[0, 2]],
    textColumns: ["text"],
    read: async (s, e) => {
      if (drops++ < 2) throw new Error("ECONNRESET: The socket connection was closed unexpectedly");
      return Array.from({ length: e - s }, (_, i) => `doc${s + i}`);
    },
  })) as any;
  await runImport(j, { files: [files[0]!], dir, open: flaky, wait: async () => {} });
  expect(j.state).toBe("done");
  expect(j.rows).toBe(2);
  expect(j.note).toBeUndefined();
});
