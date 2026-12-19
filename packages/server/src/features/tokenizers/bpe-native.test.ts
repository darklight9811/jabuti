import { expect, test } from "bun:test";
import { nativeAvailable } from "../tensor/app/native.ts";
import { trainBPE } from "./app/text/bpe-train.ts";

const corpus = "the quick brown fox jumps over the lazy dog. É verdade que não há nada como um bom pão de queijo!  Isn't it? 123 456, x = y + 2;\n\n\tindent\n";

test.skipIf(!nativeAvailable())("native BPE encodes exactly like the TypeScript one, on awkward whitespace, unicode and long inputs", () => {
  const bpe = trainBPE("t", [corpus.repeat(40)], 400);
  const lone = "a\ud800b"; // a lone surrogate
  const texts = [
    "",
    " ",
    "  ",
    "a",
    " a",
    "a b",
    "a  b",
    "a   \n\n b",
    "\n\n\n",
    "x\n \ty",
    "'s 't 're 've 'm 'll 'd",
    "it's we're they'll DON'T",
    "tab\there",
    "   mixed spaces﻿",
    "line sep",
    "emoji 🐢 and 日本語 e ção",
    "12345 6789 ",
    "!!! ??? ... ---",
    "trailing ",
    "  leading",
    corpus,
    corpus.repeat(30),
    lone,
    "word ".repeat(70000) + "end", // crosses the parallel cut points
    "ab".repeat(100000), // one very long word
  ];
  for (const t of texts) expect(Array.from(bpe.encode(t))).toEqual(Array.from(bpe.encodeJs(t)));
});
