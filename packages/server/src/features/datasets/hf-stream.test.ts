import { expect, test } from "bun:test";
import { get } from "../tokenizers/index.ts";
import { streamTokens } from "./io/token-cache.ts";
import type { OpenedFile } from "./io/huggingface.ts";

const source = { id: "s", kind: "huggingface" as const, modality: "text" as const, dataset: "o/n", config: "c", split: "train", column: "text" };
/** One file of `rows` rows of 10 characters; `reads` counts the trips to the network. */
const fake = (rows: number) => {
  const reads: number[] = [];
  const deps = {
    info: (async () => ({ partial: false, splits: [{ config: "c", split: "train", bytes: 1, files: [{ url: "u", filename: "0.parquet", size: 1 }] }] })) as never,
    open: (async (): Promise<OpenedFile> => ({
      groups: [[0, rows]],
      textColumns: ["text"],
      read: async (s, e) => {
        reads.push(s);
        return Array.from({ length: e - s }, (_, i) => String(s + i).padStart(10, "0"));
      },
    })) as never,
  };
  return { reads, deps };
};
const text = (t: Int32Array) => get("text/bytes").decode(t);

test("streaming holds one window and moves on once it has been sampled", async () => {
  const { reads, deps } = fake(5000),
    tokens = await streamTokens(source, get("text/bytes"), 0, { ...deps, want: 5000 });
  expect(tokens.length).toBe(17_000); // one slice of 1000 rows, each closed by the 7-byte end marker
  expect(text(tokens.read(0, 10))).toBe("0000000000");
  tokens.read(0, 17_000); // a window's worth sampled: fetch the next one behind our back
  await Bun.sleep(20);
  expect(text(tokens.read(0, 10))).toBe("0000001000");
  expect(reads.length).toBe(2);
});

test("a split smaller than a window is read once", async () => {
  const { reads, deps } = fake(30),
    tokens = await streamTokens(source, get("text/bytes"), 7, { ...deps, want: 5000 });
  expect(tokens.length).toBe(510);
  tokens.read(0, 510);
  tokens.read(0, 510);
  await Bun.sleep(20);
  expect(reads.length).toBe(1);
});
