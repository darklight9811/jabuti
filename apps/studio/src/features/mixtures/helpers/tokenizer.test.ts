import { expect, test } from "bun:test";
import { tokenizerFor } from "./tokenizer";

test("a new source follows its mixture, else takes a trained tokenizer over bytes", () => {
  const toks = ["text/bytes", "bpe/a", "bpe/b"].map((id) => ({ id, modality: "text", vocabSize: 256 }));
  expect(tokenizerFor("text", toks)).toBe("bpe/a");
  expect(tokenizerFor("text", toks, [{ tokenizer: "bpe/b" }])).toBe("bpe/b");
  expect(tokenizerFor("text", toks, [{ tokenizer: "text/bytes" }])).toBe("text/bytes");
  expect(tokenizerFor("text", toks.slice(0, 1))).toBe("text/bytes");
});
