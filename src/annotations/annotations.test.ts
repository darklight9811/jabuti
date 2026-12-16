import { expect, test } from "bun:test";
import { addInstruction, addPreference, addRedTeam, emptyDb, exportInstructions, review, summary } from "./index.ts";

test("four-eyes review, export of approved only, summaries", () => {
  const db = emptyDb(), i = addInstruction(db, { prompt: "Como abrir um MEI?", response: "Pelo Portal do Empreendedor.", author: "ana" });
  expect(() => review(db, i.id, { reviewer: "ana", verdict: "approve", note: "" })).toThrow("own");
  review(db, i.id, { reviewer: "bia", verdict: "approve", note: "" });
  expect(() => review(db, i.id, { reviewer: "bia", verdict: "approve", note: "" })).toThrow("already");
  expect(db.instructions[0]!.status).toBe("pending");
  expect(exportInstructions(db)).toBe("");
  review(db, i.id, { reviewer: "caio", verdict: "approve", note: "" });
  expect(exportInstructions(db)).toContain("### Resposta:\nPelo Portal do Empreendedor.");
  const r = addInstruction(db, { prompt: "x", response: "y", author: "ana" });
  review(db, r.id, { reviewer: "bia", verdict: "reject", note: "" }); review(db, r.id, { reviewer: "caio", verdict: "reject", note: "" });
  expect(r.status).toBe("rejected");
  addPreference(db, { prompt: "p", a: "1", b: "2", chosen: "b", rater: "bia" });
  addRedTeam(db, { prompt: "p", output: "o", category: "religiao", verdict: "biased", notes: "", author: "ana" });
  expect(() => addRedTeam(db, { prompt: "p", output: "o", category: "x" as any, verdict: "safe", notes: "", author: "ana" })).toThrow();
  const s = summary(db);
  expect(s.instructions).toEqual({ total: 2, approved: 1, pending: 0 });
  expect(s.redteam.find((c) => c.category === "religiao")).toEqual({ category: "religiao", total: 1, bad: 1 });
});
