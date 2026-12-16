import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startStudio } from "./index.ts";

test("studio: edit workspace, train with 2 local worker processes, generate", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-studio-")), s = startStudio({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const url = `http://localhost:${s.server.port}`, call = (m: string, p: string, b?: unknown) => fetch(`${url}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  expect(await (await fetch(url)).text()).toContain("jabuti studio");
  const state = await call("GET", "state");
  expect(state.tokenizers.map((t: any) => t.id)).toContain("text/bytes");
  await call("PUT", "workspace", {
    sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) }],
    mixtures: [{ id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] }],
  });
  expect((await call("GET", "describe?source=t&tokenizer=text/bytes")).tokens).toBe(400);
  expect((await call("POST", "tokenize", { tokenizer: "text/bytes", text: "ab" })).ids).toEqual([97, 98]);
  await call("POST", "train", { mixture: "m", steps: 8, strategy: "sync", workers: 2, batch: 2, ctx: 8, dim: 16, heads: 2, layers: 1, lr: 0.003 });
  let j: any;
  for (let i = 0; i < 100 && !j?.done; i++) { await Bun.sleep(200); j = await call("GET", "job"); }
  expect(j.done).toBe(true);
  expect((await call("POST", "generate", { prompt: "ab", n: 5, temperature: 0.5 })).text.length).toBeGreaterThan(0);
  s.stop();
}, 30_000);
