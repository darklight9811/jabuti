import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { libBuilt } from "../native/lib.ts";
import { setNativeVec } from "../native/vec.ts";
import { openSource } from "./io/sources.ts";

const bits = [
  "Olá mundo",
  "olá   MUNDO",
  "ÓLA mundo",
  "ΣΑΣ ΟΔΟΣ",
  "σας οδος",
  "İstanbul",
  "x",
  "",
  " ",
  "\n",
  "\n\n",
  "\n \n",
  "\n\t\n\n",
  "\n \n",
  "\r\n\r\n",
  " ",
  "﻿",
  "\u0085",
  "a b",
  "a b",
  "🐢 sim",
  "linha\núnica",
  "fim ",
];
const rnd = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

test.skipIf(!libBuilt())("native paragraph dedup keeps, drops and rejoins exactly like the TypeScript, across files", async () => {
  const r = rnd(3),
    dir = mkdtempSync(join(tmpdir(), "dedup-"));
  try {
    for (let f = 0; f < 60; f++)
      writeFileSync(
        join(dir, `${String(f).padStart(3, "0")}.txt`),
        Array.from({ length: 1 + Math.floor(r() * 12) }, () => bits[Math.floor(r() * bits.length)]).join(r() < 0.5 ? "\n\n" : r() < 0.5 ? "\n \n" : ""),
      );
    const run = async () => {
      const out: string[] = [];
      for await (const s of openSource({ id: "d", kind: "folder", path: dir, modality: "text", dedup: true } as any).samples()) out.push(s.id + "|" + s.raw);
      return out;
    };
    setNativeVec(false);
    const want = await run();
    setNativeVec(true);
    const got = await run();
    expect(got).toEqual(want);
    expect(want.length).toBeGreaterThan(20);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
