import { expect, test } from "bun:test";
import { popularHf } from "./io/huggingface.ts";

test("popular datasets: the board's ids with the Hub's details, and nothing when the board is missing", async () => {
  const asked: string[] = [];
  const get = (async (url: string) => {
    asked.push(url);
    if (url === "http://old/") return new Response('<a class="btn" href="/data?tokenizer=bpe&dataset=a%2Fb">🤗 a/b · 3</a>');
    if (url === "http://board/datasets")
      return Response.json([
        { id: "a/b", runs: 3 },
        { id: "../x", runs: 9 },
        { id: "gone/one", runs: 1 },
      ]);
    if (url.endsWith("/api/datasets/a/b")) return Response.json({ id: "a/b", downloads: 5, tags: ["license:mit", "language:pt"] });
    return Response.json({ error: "not found" }, { status: 404 });
  }) as unknown as typeof fetch;
  expect(await popularHf("http://board/", get)).toMatchObject([{ id: "a/b", runs: 3, license: "mit", languages: ["pt"] }]);
  // a board without the list: read its front page
  expect(await popularHf("http://old", get)).toMatchObject([{ id: "a/b", runs: 3 }]);
  expect(asked.some((u) => u.includes(".."))).toBe(false);
  expect(await popularHf("http://other", get)).toEqual([]);
  expect(await popularHf("", get)).toEqual([]);
}, 30_000);
