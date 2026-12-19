import { expect, test } from "bun:test";
import { clean, parseCall } from "./prompt";

const block = `### Ferramentas:\n- jabuti.time(): now\nPara usar uma ferramenta escreva <tool>{"name":"servidor.ferramenta","arguments":{}}</tool>`;

test("only the model's own turn counts: what it runs on with is neither shown nor called", () => {
  const ran = `Olá! Como posso ajudar?\n\n${block}`;
  expect(clean(ran)).toBe("Olá! Como posso ajudar?");
  expect(parseCall(ran)).toBeNull();
  expect(clean(`\n### Resposta:\n${ran}`)).toBe("Olá! Como posso ajudar?");
  const asked = `<tool>{"name":"jabuti.time","arguments":{}}</tool>\n\n### Resultado:\n{"made":"up"}`;
  expect(parseCall(asked)).toMatchObject({ server: "jabuti", tool: "time" });
});
