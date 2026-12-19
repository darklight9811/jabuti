import { expect, test } from "bun:test";
import { clean, cleanTitle, parseCall, compactPrompt, partsOf, summaryOf, usageOf } from "./prompt";

const block = `### Ferramentas:\n- jabuti.time(): now\nPara usar uma ferramenta escreva <tool>{"name":"servidor.ferramenta","arguments":{}}</tool>`;

test("only the model's own turn counts: what it runs on with is neither shown nor called", () => {
  const ran = `Olá! Como posso ajudar?\n\n${block}`;
  expect(clean(ran)).toBe("Olá! Como posso ajudar?");
  expect(parseCall(ran)).toBeNull();
  expect(clean(`\n### Resposta:\n${ran}`)).toBe("Olá! Como posso ajudar?");
  const asked = `<tool>{"name":"jabuti.time","arguments":{}}</tool>\n\n### Resultado:\n{"made":"up"}`;
  expect(parseCall(asked)).toMatchObject({ name: "jabuti.time" });
});

test("a chat is renamed only by a model that answers in the trained title form", () => {
  expect(cleanTitle("Título: Capital da França.<|fim|>\n\n### Instrução:")).toBe("Capital da França");
  expect(cleanTitle("Um ano tem doze meses.")).toBe("");
});

test("compaction puts a summary in place of the earlier messages", () => {
  const msgs = ["Qual é a capital? " + "x".repeat(400), "Brasília. É no Distrito Federal.", "E a maior cidade?"].map((text, i) => ({
    id: String(i),
    role: i % 2 ? ("assistant" as const) : ("user" as const),
    text,
    at: i,
  }));
  expect(compactPrompt(msgs.slice(0, 2))).toContain("Usuário: Qual é a capital?\nJabuti: Brasília.");
  expect(summaryOf("Resumo: falamos da capital.<|fim|>", msgs)).toEqual({ summary: "falamos da capital.", written: true });
  const cut = summaryOf("O Sol é uma estrela.", msgs.slice(0, 2));
  expect(cut.written).toBe(false);
  expect(cut.summary).toBe("Usuário: Qual é a capital?\nJabuti: Brasília.");
  const compacted = { upTo: 2, ...cut },
    sent = partsOf(msgs.slice(compacted.upTo), "", "", "", compacted.summary);
  expect(sent.length).toBe(1);
  expect((sent[0] as { text: string }).text).toStartWith("### Resumo:\nUsuário: Qual é a capital?");
  expect(usageOf(msgs, compacted, "", "", 100, 1).total).toBeLessThan(usageOf(msgs, undefined, "", "", 100, 1).total);
});
