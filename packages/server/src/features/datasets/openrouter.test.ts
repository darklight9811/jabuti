import { expect, test } from "bun:test";
import { openDb } from "../db/index.ts";
import { generateText, listModels } from "./io/openrouter.ts";

const ok = (text: string) => new Response(JSON.stringify({ choices: [{ message: { content: ` ${text} ` } }] }));

test("generates one file per document and reports failures", async () => {
  let calls = 0;
  const get = (async (_u: string, init: RequestInit) => {
    calls++;
    const b = JSON.parse(String(init.body));
    return calls === 2 ? new Response(JSON.stringify({ error: { message: "rate limited" } }), { status: 429 }) : ok(`doc about ${b.messages[1].content.length}`);
  }) as unknown as typeof fetch;
  const r = await generateText({ apiKey: "k", model: "m", instruction: "write", count: 3, get });
  expect(r.files.length).toBe(2);
  expect(r.failed[0]!.why).toBe("rate limited");
  expect(r.files[0]!.text.startsWith("doc")).toBe(true);
});

test("throws the server's reason when every request fails, and needs a key", async () => {
  const get = (async () => new Response(JSON.stringify({ error: { message: "bad key" } }), { status: 401 })) as unknown as typeof fetch;
  await expect(generateText({ apiKey: "k", model: "m", instruction: "x", count: 2, get })).rejects.toThrow("bad key");
  await expect(generateText({ apiKey: "", model: "m", instruction: "x", count: 1 })).rejects.toThrow("API key");
});

test("settings live per user and an empty value deletes", () => {
  const db = openDb(":memory:");
  db.set("a", "1");
  db.set("a", "2");
  db.set("a", "9", "u2");
  expect(db.get("a")).toBe("2");
  expect(db.get("a", "u2")).toBe("9");
  db.set("a", "");
  expect(db.get("a")).toBeUndefined();
});

test("lists the models that write text, by name, without a key", async () => {
  let sent: unknown;
  const get = (async (url: string, init: RequestInit) => {
    sent = [url, init.headers];
    return Response.json({ data: [{ id: "b/b", name: "B" }, { id: "a/a" }, { id: "c/img", name: "C", architecture: { output_modalities: ["image"] } }] });
  }) as unknown as typeof fetch;
  expect(await listModels(get)).toEqual([
    { id: "a/a", name: "a/a" },
    { id: "b/b", name: "B" },
  ]);
  expect(sent).toEqual(["https://openrouter.ai/api/v1/models", undefined]);
});
