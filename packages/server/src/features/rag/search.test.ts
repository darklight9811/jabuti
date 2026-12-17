import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chunkText, searchSources } from "./app/search.ts";

test("search ranks the passage that matches, ignoring accents and case", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rag-"));
  writeFileSync(join(dir, "a.txt"), "O jabuti é um réptil terrestre de casco alto.\n\nA capital do Brasil é Brasília, no planalto central.\n\nFutebol é um esporte popular.");
  const hits = await searchSources([{ id: "d", kind: "folder", modality: "text", path: dir }], "Qual a CAPITAL do brasil?", 2);
  expect(hits[0]!.text).toContain("Brasília");
  expect(hits[0]!.source).toBe("d");
  expect(await searchSources([{ id: "d", kind: "folder", modality: "text", path: dir }], "zzzz", 2)).toEqual([]);
});

test("long text is cut into bounded chunks", () => {
  const ch = chunkText(("palavra ".repeat(100) + "\n\n").repeat(10));
  expect(ch.length).toBeGreaterThan(1);
  expect(Math.max(...ch.map((c) => c.length))).toBeLessThanOrEqual(1300);
});
