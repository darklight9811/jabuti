import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectRepo, fromText, htmlToText, scrape } from "./index.ts";

test("htmlToText drops scripts and chrome, keeps paragraphs and decodes entities", () => {
  const t = htmlToText("<html><nav>menu</nav><script>x()</script><h1>Título</h1><p>Olá &amp; bem-vindo</p><p>Segundo</p></html>");
  expect(t).toBe("Título\n\nOlá & bem-vindo\n\nSegundo");
});

test("fromText splits documents on --- lines", () => {
  expect(fromText("a\n\n---\nb\n---\n  \n").map((f) => f.text)).toEqual(["a", "b"]);
});

test("scrape: one file per good page, failures reported", async () => {
  const s = Bun.serve({
    port: 0,
    fetch: (r) => (new URL(r.url).pathname === "/ok" ? new Response("<p>texto</p>", { headers: { "content-type": "text/html" } }) : new Response("no", { status: 404 })),
  });
  const r = await scrape([`http://127.0.0.1:${s.port}/ok`, `http://127.0.0.1:${s.port}/missing`, "ftp://x"]);
  s.stop(true);
  expect(r.files).toHaveLength(1);
  expect(r.files[0]!.text).toContain("texto");
  expect(r.failed.map((f) => f.why)).toEqual(["HTTP 404", "only http(s) URLs"]);
});

test("collectRepo keeps source files with a path header and skips lockfiles, node_modules and binaries", () => {
  const d = mkdtempSync(join(tmpdir(), "repo-"));
  mkdirSync(join(d, "src"));
  mkdirSync(join(d, "node_modules"));
  writeFileSync(join(d, "src", "a.ts"), "export const a = 1;");
  writeFileSync(join(d, "bun.lock"), "x");
  writeFileSync(join(d, "node_modules", "b.js"), "x");
  writeFileSync(join(d, "logo.png"), "x");
  writeFileSync(join(d, "README.md"), "# oi");
  expect(collectRepo(d).map((f) => f.path)).toEqual(["README.md", "src/a.ts"]);
  expect(collectRepo(d)[1]!.text).toBe("# file: src/a.ts\nexport const a = 1;");
});

test("scrape crawls same-site links breadth-first and stops at the page limit", async () => {
  const page = (links: string[]) => new Response(`<p>p</p>${links.map((l) => `<a href="${l}">x</a>`).join("")}`, { headers: { "content-type": "text/html" } });
  const s = Bun.serve({
    port: 0,
    fetch: (r) => {
      const p = new URL(r.url).pathname;
      return p === "/" ? page(["/a", "/b", "/pic.png", "http://other.example/z"]) : p === "/a" ? page(["/c", "/"]) : page([]);
    },
  });
  const base = `http://127.0.0.1:${s.port}`;
  expect((await scrape([base + "/"], { limit: 10 })).files).toHaveLength(4); // / /a /b /c; no image, no other site, no revisit
  expect((await scrape([base + "/"], { limit: 2 })).files).toHaveLength(2);
  expect((await scrape([base + "/"])).files.length).toBeLessThanOrEqual(10); // default
  s.stop(true);
});

test("entries: list, add (numbered, never overwrites), view, delete, and no escaping the folder", async () => {
  const { addEntry, deleteEntry, listEntries, readEntry } = await import("./index.ts"),
    d = mkdtempSync(join(tmpdir(), "entries-"));
  expect(await addEntry(d, "primeiro")).toBe("001.txt");
  expect(await addEntry(d, "segundo")).toBe("002.txt");
  expect(await addEntry(d, "x", "nota.txt")).toBe("nota.txt");
  await expect(addEntry(d, "y", "nota.txt")).rejects.toThrow("already exists");
  await expect(addEntry(d, "y", "../fora.txt")).rejects.toThrow("invalid key");
  await expect(addEntry(d, "  ")).rejects.toThrow("empty");
  expect((await listEntries(d)).map((e) => e.name)).toEqual(["001.txt", "002.txt", "nota.txt"]);
  expect(await readEntry(d, "002.txt")).toBe("segundo");
  await deleteEntry(d, "001.txt");
  expect(await addEntry(d, "de novo")).toBe("003.txt");
  await expect(readEntry(d, "001.txt")).rejects.toThrow("no such entry");
});

test("entries are paged and searched: only the page's files are opened, totals cover the whole folder", async () => {
  const { addEntry, entryTotals, pageEntries } = await import("./index.ts"),
    d = mkdtempSync(join(tmpdir(), "entries-page-"));
  for (let i = 0; i < 130; i++) await addEntry(d, `texto número ${i}`, `doc-${String(i).padStart(3, "0")}.txt`);
  await addEntry(d, "outro", "nota.txt");
  const first = await pageEntries(d, { limit: 50 }),
    last = await pageEntries(d, { offset: 100, limit: 50 });
  expect(first.total).toBe(131);
  expect(first.items.length).toBe(50);
  expect(first.items[0]).toMatchObject({ name: "doc-000.txt", preview: "texto número 0" });
  expect(last.items.length).toBe(31); // the last page is short
  expect(last.items.at(-1)!.name).toBe("nota.txt");
  expect((await pageEntries(d, { q: "NOTA" })).items.map((e) => e.name)).toEqual(["nota.txt"]); // case-insensitive name search
  expect((await pageEntries(d, { offset: 500 })).items).toEqual([]);
  expect((await pageEntries(d, { limit: 99999 })).items.length).toBe(131); // an absurd limit is capped (at 200), here that still covers everything
  expect(first.bytes).toBe((await entryTotals(d)).bytes);
  expect((await entryTotals(d)).count).toBe(131);
});
