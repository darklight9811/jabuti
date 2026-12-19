import { expect, test } from "bun:test";
import { libBuilt } from "../native/lib.ts";
import { redact, scanRedact, scanText } from "./index.ts";

// Fragments that hit and nearly hit every detector, plus separators that decide where a match starts and ends (JavaScript's \s includes U+00A0, U+2003, U+FEFF).
const bits = [
  "123.456.789-09",
  "12345678909",
  "111.111.111-11",
  "123.456.789-10",
  "12.345.678/0001-95",
  "11222333000181",
  "11.222.333/0001-81",
  "a.b+c@exemplo.com.br",
  "x@y",
  "@z.com",
  "a@b.c.",
  "u_1@d-e.f-g.hh",
  "(11) 98765-4321",
  "11 987654321",
  "+55 11 98765-4321",
  "+5511987654321",
  "+55  (21)3456-7890",
  "1198765432",
  "119876543210",
  "98765-4321",
  "9",
  "0",
  "7",
  "5",
  "+",
  "-",
  ".",
  "/",
  "(",
  ")",
  "@",
  " ",
  "  ",
  "\n",
  "\t",
  " ",
  " ",
  "﻿",
  "\u0085",
  "ção ",
  "日本",
  "🐢",
  "a",
  "Z",
  "_",
  "foo",
  "12",
  "123",
  "1234",
  "12345",
];
const rnd = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

test.skipIf(!libBuilt())("the Rust PII pass finds and redacts exactly what scanText + redact do", () => {
  const r = rnd(7);
  let hits = 0;
  for (let k = 0; k < 4000; k++) {
    const text = Array.from({ length: 1 + Math.floor(r() * 14) }, () => bits[Math.floor(r() * bits.length)]).join(r() < 0.3 ? " " : "");
    const f = scanText(text),
      want = { n: f.length, text: f.length ? redact(text, f) : text },
      got = scanRedact(text);
    if (got.n !== want.n || got.text !== want.text) throw new Error(`mismatch on ${JSON.stringify(text)}: want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
    hits += want.n;
  }
  expect(hits).toBeGreaterThan(2000); // the fuzz really exercises matches
  expect(scanRedact("meu cpf 529.982.247-25 e email a@b.com").text).toBe("meu cpf [CPF] e email [EMAIL]");
  expect(scanRedact("nada aqui")).toEqual({ n: 0, text: "nada aqui" });
});
