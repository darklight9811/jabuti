import { expect, test } from "bun:test";
import { columnReader } from "./io/huggingface.ts";

const data: Record<string, unknown[]> = { question: ["2+2?", "", "sky?"], answer: ["4", "x", "blue"] };
const file = { textColumns: ["question", "answer"], read: async (s: number, e: number, c: string) => data[c]!.slice(s, e) };

test("a column template fills from several columns and drops incomplete rows", async () => {
  const r = columnReader(file, "Q: {question}\\nA: {answer}", "f");
  expect(await r.read(0, 3)).toEqual(["Q: 2+2?\nA: 4", undefined, "Q: sky?\nA: blue"]);
  expect(() => columnReader(file, "{nope}", "f")).toThrow("not a text column");
  expect(columnReader(file, "answer", "f").column).toBe("answer");
});
