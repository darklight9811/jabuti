import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanCopy } from "./index.ts";

const dirs = () => [mkdtempSync(join(tmpdir(), "jabuti-raw-")), mkdtempSync(join(tmpdir(), "jabuti-clean-"))] as const;

test("the shared copy of a folder has no PII and no repeated paragraph; the original is untouched", async () => {
  const [raw, out] = dirs(),
    text = "write to ana@example.com\n\nsame paragraph";
  await Bun.write(join(raw, "a.txt"), text);
  await Bun.write(join(raw, "sub", "b.txt"), "same paragraph\n\nnew one");
  await cleanCopy({ id: "c", kind: "folder", modality: "text", path: raw, pii: "redact", dedup: true }, out);
  expect(await Bun.file(join(out, "a.txt")).text()).not.toContain("ana@example.com");
  expect(await Bun.file(join(out, "sub", "b.txt")).text()).toBe("new one");
  expect(await Bun.file(join(raw, "a.txt")).text()).toBe(text);
});

test("the shared copy of a parallel source stays pairs, without PII or duplicates", async () => {
  const [raw, out] = dirs(),
    pair = { pt: "Escreva para ana@example.com hoje mesmo", en: "Write to ana@example.com today please", license: "cc0", origin: "test" };
  await Bun.write(join(raw, "p.jsonl"), [pair, pair].map((p) => JSON.stringify(p)).join("\n"));
  await cleanCopy({ id: "p", kind: "parallel", modality: "text", path: raw, pii: "redact" }, out);
  const lines = (await Bun.file(join(out, "pairs.jsonl")).text()).split("\n");
  expect(lines.length).toBe(1);
  expect(lines[0]).not.toContain("ana@example.com");
  expect(JSON.parse(lines[0]!).pt).toStartWith("Escreva");
});
