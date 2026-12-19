import { expect, test } from "bun:test";
import { addInstruction, addPreference, addRedTeam, emptyDb, exportInstructions, review, summary } from "./index.ts";

test("four-eyes review, export of approved only, summaries", () => {
  const db = emptyDb(),
    i = addInstruction(db, { prompt: "Como abrir um MEI?", response: "Pelo Portal do Empreendedor.", author: "ana" });
  expect(() => review(db, i.id, { reviewer: "ana", verdict: "approve", note: "" })).toThrow("own");
  review(db, i.id, { reviewer: "bia", verdict: "approve", note: "" });
  expect(() => review(db, i.id, { reviewer: "bia", verdict: "approve", note: "" })).toThrow("already");
  expect(db.instructions[0]!.status).toBe("pending");
  expect(exportInstructions(db)).toBe("");
  review(db, i.id, { reviewer: "caio", verdict: "approve", note: "" });
  expect(exportInstructions(db)).toContain("### Resposta:\nPelo Portal do Empreendedor.");
  const r = addInstruction(db, { prompt: "x", response: "y", author: "ana" });
  review(db, r.id, { reviewer: "bia", verdict: "reject", note: "" });
  review(db, r.id, { reviewer: "caio", verdict: "reject", note: "" });
  expect(r.status).toBe("rejected");
  addPreference(db, { prompt: "p", a: "1", b: "2", chosen: "b", rater: "bia" });
  addRedTeam(db, { prompt: "p", output: "o", category: "religiao", verdict: "biased", notes: "", author: "ana" });
  expect(() => addRedTeam(db, { prompt: "p", output: "o", category: "x" as any, verdict: "safe", notes: "", author: "ana" })).toThrow();
  const s = summary(db);
  expect(s.instructions).toEqual({ total: 2, approved: 1, pending: 0 });
  expect(s.redteam.find((c) => c.category === "religiao")).toEqual({ category: "religiao", total: 1, bad: 1 });
});

import { checkLanguage, languageEvalItems } from "./index.ts";

test("bilingual instructions: schema, pairing, language-ID checks, and the language-matching eval items", () => {
  const db = emptyDb();
  const pt = addInstruction(db, {
    prompt: "Explique o que é uma API para o meu time, por favor.",
    response: "Uma API é uma interface que permite que programas conversem entre si, e o time usa isso para integrar serviços.",
    author: "ana",
    behavior: "match",
  });
  const en = addInstruction(db, {
    prompt: "Explain what an API is for my team, please.",
    response: "An API is an interface that lets programs talk to each other, and the team uses it to integrate services.",
    author: "bob",
    pairOf: pt.id,
  });
  expect(db.instructions.find((i) => i.id === pt.id)!.pairOf).toBe(en.id); // symmetric
  expect(checkLanguage(pt, db.instructions)).toEqual([]);
  expect(checkLanguage(en, db.instructions)).toEqual([]);
  expect(() => addInstruction(db, { prompt: "x", response: "y", author: "a", pairOf: "nope" })).toThrow("no such item");
  expect(() => addInstruction(db, { prompt: "x", response: "y", author: "a", behavior: "bogus" as any })).toThrow("behavior");
  // wrong language answer
  const bad = addInstruction(db, {
    prompt: "Explique o que é uma API para o meu time, por favor.",
    response: "An API is an interface that lets programs talk to each other and the team uses it.",
    author: "c",
  });
  expect(checkLanguage(bad)[0]).toContain("expected pt");
  // switch on request: asked in PT to answer in English is fine; behavior match with different languages is not
  const sw = addInstruction(db, {
    prompt: "Responda em inglês: o que é uma API para o meu time?",
    response: "An API is an interface that lets programs talk to each other and the team uses it.",
    author: "d",
    responseLang: "en",
    behavior: "switch",
  });
  expect(checkLanguage(sw)).toEqual([]);
  expect(checkLanguage({ ...sw, behavior: "match" })[0]).toContain("match");
  // keep-terms: PT prose around English identifiers and code is still PT
  const kt = addInstruction(db, {
    prompt: "Como eu faço o deploy da minha API para os usuários?",
    response: "Você faz o deploy com `docker push` e depois roda o comando abaixo para o time.\n```\ndocker run api\n```",
    author: "e",
    behavior: "keep-terms",
  });
  expect(checkLanguage(kt)).toEqual([]);
  // code comments in PT as asked
  const cc = addInstruction(db, {
    prompt: "Escreva uma função em JS que soma dois números, com comentários em português.",
    response: "```js\n// soma os dois números que o usuário informa\nfunction add(a, b) { return a + b; }\n```",
    author: "f",
    responseLang: "pt",
    behavior: "code-comments",
  });
  expect(checkLanguage(cc)).toEqual([]);
  for (const i of db.instructions) i.status = "approved";
  const items = languageEvalItems(db.instructions);
  expect(items.length).toBe(db.instructions.length - 1); // the inconsistent one is excluded
  expect(items.find((x) => x.prompt.startsWith("Responda em inglês"))!.expect).toBe("en");
});
