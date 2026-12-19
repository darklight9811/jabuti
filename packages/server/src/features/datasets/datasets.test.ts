import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describeSource, makeBatcher, type SourceConfig } from "./index.ts";

const dir = mkdtempSync(join(tmpdir(), "jabuti-"));
writeFileSync(join(dir, "a.txt"), "aaaa".repeat(20));
const sources: SourceConfig[] = [
  { id: "files", kind: "folder", modality: "text", path: dir },
  { id: "b", kind: "inline", modality: "text", text: "bbbb".repeat(20) },
];
const mix = (wa: number, wb: number) => ({
  id: "m",
  entries: [
    { source: "files", weight: wa, tokenizer: "text/bytes" },
    { source: "b", weight: wb, tokenizer: "text/bytes" },
  ],
});

test("batches are shifted windows; weights select the source", async () => {
  const b = await makeBatcher(sources, mix(0, 1), { ctx: 8, B: 3, seed: 1 }),
    batch = b.next();
  expect(batch.x.length).toBe(24);
  expect(batch.x.includes(97)).toBe(false); // only 'b' (and its end marker)
  const c = await makeBatcher(sources, mix(1, 1), { ctx: 8, B: 64, seed: 1 }),
    seen = new Set(c.next().x);
  expect([seen.has(97), seen.has(98)]).toEqual([true, true]);
});

test("seeds give different shards, same seed is reproducible", async () => {
  const mk = (seed: number) => makeBatcher(sources, mix(1, 1), { ctx: 8, B: 16, seed }).then((b) => b.next().x);
  expect(await mk(1)).toEqual(await mk(1));
  expect(await mk(1)).not.toEqual(await mk(2));
});

test("modality mismatch is rejected; stats describe a source", async () => {
  await expect(makeBatcher(sources, { id: "x", entries: [{ source: "b", weight: 1, tokenizer: "image/none" }] }, { ctx: 4, B: 1, seed: 1 })).rejects.toThrow();
  const s = await describeSource(sources[0]!, "text/bytes");
  expect(s).toMatchObject({ samples: 1, tokens: 80, distinct: 1 });
});

import { sha256 } from "../governance/index.ts";
import { openSource } from "./index.ts";
test("governance filters: PII redacted/dropped, deleted hashes excluded", async () => {
  const text = "meu cpf 529.982.247-25 e email a@b.com";
  const read = async (extra: object) => {
    const out: string[] = [];
    for await (const s of openSource({ id: "x", kind: "inline", modality: "text", text, ...extra } as SourceConfig).samples()) out.push(s.raw as string);
    return out;
  };
  expect(await read({ pii: "redact" })).toEqual(["meu cpf [CPF] e email [EMAIL]"]);
  expect(await read({ pii: "drop" })).toEqual([]);
  expect(await read({ exclude: [sha256(text)] })).toEqual([]);
  expect(await read({})).toEqual([text]);
});

test("evaluation folders cannot be training sources", () => {
  expect(() => openSource({ id: "s", kind: "folder", modality: "text", path: "data/evals/safety" })).toThrow("evaluation folder");
  expect(() => openSource({ id: "s", kind: "folder", modality: "text", path: "data/corpus" })).not.toThrow();
});
