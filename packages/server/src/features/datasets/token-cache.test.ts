import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { get } from "../tokenizers/index.ts";
import { tokenizeSource, type SourceConfig } from "./index.ts";
import { cachedTokens } from "./io/token-cache.ts";

test("cached tokens equal the in-memory ones, are reused, and change when the data does", async () => {
  const data = mkdtempSync(join(tmpdir(), "tc-data-")),
    cache = mkdtempSync(join(tmpdir(), "tc-cache-")),
    tok = get("text/bytes");
  writeFileSync(join(data, "a.txt"), "olá mundo");
  writeFileSync(join(data, "b.txt"), "ação");
  const c: SourceConfig = { id: "s", kind: "folder", modality: "text", path: data },
    want = await tokenizeSource(c, tok, true);
  const t = await cachedTokens(c, tok, cache);
  expect(t.length).toBe(want.length);
  expect([...t.read(2, 5)]).toEqual([...want.subarray(2, 7)]);
  await cachedTokens(c, tok, cache);
  expect(readdirSync(cache).length).toBe(1); // second call found the file
  writeFileSync(join(data, "c.txt"), "novo texto");
  expect((await cachedTokens(c, tok, cache)).length).toBe((await tokenizeSource(c, tok, true)).length);
  expect(readdirSync(cache).length).toBe(2); // new content, new entry
});
