// Download the prebuilt Rust library for this OS/CPU from the latest GitHub release into native/bin/ (no Rust toolchain needed). `JABUTI_RELEASE=<tag>` picks another release.
import { mkdirSync } from "node:fs";
import { prebuiltName } from "../packages/server/src/features/native/lib.ts";

const tag = process.env.JABUTI_RELEASE,
  base = "https://github.com/darklight9811/jabuti/releases";
const url = `${base}/${tag ? `download/${tag}` : "latest/download"}/${prebuiltName}`;
const res = await fetch(url);
if (!res.ok) {
  console.error(`no prebuilt library for ${process.platform}-${process.arch} at ${url} (${res.status}); build it instead: bun run build:native`);
  process.exit(1);
}
const out = new URL(`../native/bin/${prebuiltName}`, import.meta.url);
mkdirSync(new URL("../native/bin/", import.meta.url), { recursive: true });
await Bun.write(out, res);
console.log(`saved ${out.pathname}`);
