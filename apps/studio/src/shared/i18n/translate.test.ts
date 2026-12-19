import { expect, test } from "bun:test";
import messages from "./messages.json";
import { translator } from "./translate.ts";
import { children, props } from "./props.ts";

test("every string has Portuguese and Chinese, with no value that English does not have", () => {
  const values = (s: string) => new Set(s.match(/\{\d+\}/g));
  for (const [en, both] of Object.entries(messages as Record<string, string[]>)) {
    expect(both.length).toBe(2);
    for (const said of both) {
      expect(said).not.toBe("");
      for (const v of values(said)) expect([en, values(en).has(v)]).toEqual([en, true]);
    }
  }
});

test("whole strings, strings with values, and text nobody translated", () => {
  const pt = translator("pt");
  expect(pt("Cancel")).toBe("Cancelar");
  expect(pt(" Cancel ")).toBe(" Cancelar ");
  expect(pt("Delete my-model?")).toBe("Excluir my-model?");
  expect(translator("zh")("Cancel")).toBe("取消");
  expect(pt("something a person wrote")).toBe("something a person wrote");
  expect(pt.exact("Delete my-model?")).toBe("Delete my-model?");
  expect(pt(pt("Models"))).toBe("Modelos");
  expect(pt("Modelfile")).toBe("Modelfile");
});

test("a sentence split by values is translated as one, without moving its siblings", () => {
  const pt = translator("pt"),
    el = { el: true };
  expect(children(["Delete ", "x", "?", el], pt)).toEqual(["Excluir x?", null, null, el]);
  const select = props("option", { children: "Cancel" }, false, pt, true);
  expect(select).toMatchObject({ value: "Cancel", children: "Cancelar" });
  expect(props("p", { translate: "no", children: "Cancel" }, false, pt, true).children).toBe("Cancel");
});
