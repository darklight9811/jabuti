// Rows of public Hugging Face datasets for the reading tasks: `bun scripts/jabuti-1/fetch-corpus.ts <outdir>`.
// Only rows are fetched through the public datasets-server API; nothing about the machine is sent.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const out = process.argv[2] ?? "corpus";
const from = Number(process.argv[3] ?? 0),
  to = Number(process.argv[4] ?? 1500); // row window, so a bigger corpus is a second fetch
mkdirSync(out, { recursive: true });
const SOURCES = [
  { id: "wiki-pt", lang: "pt", dataset: "wikimedia/wikipedia", config: "20231101.pt", license: "CC-BY-SA-3.0" },
  { id: "wiki-simple", lang: "en", dataset: "wikimedia/wikipedia", config: "20231101.simple", license: "CC-BY-SA-3.0" },
  { id: "wiki-es", lang: "es", dataset: "wikimedia/wikipedia", config: "20231101.es", license: "CC-BY-SA-3.0" },
  { id: "tinystories", lang: "en", dataset: "roneneldan/TinyStories", config: "default", license: "CDLA-Sharing-1.0" },
];
for (const s of SOURCES) {
  if (existsSync(join(out, `${s.id}.json`)) && !process.argv.includes("--again")) continue;
  const rows: { title?: string; text: string }[] = [];
  for (let offset = from; offset < to; offset += 100) {
    const url = `https://datasets-server.huggingface.co/rows?dataset=${encodeURIComponent(s.dataset)}&config=${s.config}&split=train&offset=${offset + (s.id === "wiki-es" ? 5000 : 0)}&length=100`;
    let r = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    for (let t = 0; r.status === 429 && t < 8; t++) {
      await Bun.sleep(8000 * (t + 1)); // rate limited: wait longer each time
      r = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    }
    if (!r.ok) {
      console.log(s.id, offset, r.status);
      break;
    }
    const j = (await r.json()) as { rows: { row: { title?: string; text: string } }[] };
    rows.push(...j.rows.map((x) => ({ title: x.row.title, text: x.row.text })));
    await Bun.sleep(300);
  }
  writeFileSync(join(out, `${s.id}.json`), JSON.stringify({ ...s, rows }));
  console.log(s.id, rows.length);
}
