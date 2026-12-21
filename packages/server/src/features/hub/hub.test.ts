import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "../../server.ts";
import { GPT } from "../model/index.ts";
import { saveCheckpoint } from "../training/index.ts";

/** A stand-in for the Hub: enough of repo creation, LFS and commit to see what an export sends. */
const fakeHub = () => {
  const commits: { repo: string; lines: any[] }[] = [],
    uploaded = new Map<string, string>(),
    repos = new Map<string, boolean>([["ana/public", false]]);
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      if (path.startsWith("/put/")) return (uploaded.set(path.slice(5), await req.text()), new Response());
      if (req.headers.get("authorization") !== "Bearer hf_good") return Response.json({ error: "no" }, { status: 401 });
      if (path === "/api/whoami-v2") return Response.json({ name: "ana" });
      if (path === "/api/repos/create") {
        const b = (await req.json()) as any,
          id = `${b.organization ?? "ana"}/${b.name}`;
        if (repos.has(id)) return Response.json({ error: "exists" }, { status: 409 });
        repos.set(id, b.private);
        return Response.json({});
      }
      if (path.endsWith("/info/lfs/objects/batch"))
        return Response.json({ objects: ((await req.json()) as any).objects.map((o: any) => ({ ...o, actions: { upload: { href: `${server.url}put/${o.oid}` } } })) });
      const commit = path.match(/^\/api\/(?:model|dataset)s\/(.+)\/commit\/main$/);
      if (commit) {
        commits.push({ repo: commit[1]!, lines: (await req.text()).split("\n").map((l) => JSON.parse(l)) });
        return Response.json({});
      }
      const info = path.match(/^\/api\/(?:model|dataset)s\/(.+)$/);
      return info ? Response.json({ private: repos.get(info[1]!) }) : new Response("?", { status: 404 });
    },
  });
  return { server, commits, uploaded };
};

test("export to Hugging Face: a dataset goes out redacted and private, and a public repo is not overwritten by surprise", async () => {
  const hub = fakeHub(),
    was = process.env.HF_HUB_URL;
  process.env.HF_HUB_URL = hub.server.url.origin;
  const dir = mkdtempSync(join(tmpdir(), "jabuti-hub-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const call = (m: string, p: string, b?: unknown) => fetch(`http://localhost:${s.server.port}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  try {
    await call("PUT", "workspace", { sources: [{ id: "pt", kind: "inline", modality: "text", text: "escreva para ana@example.com", pii: "redact" }], mixtures: [] });
    expect((await call("POST", "huggingface/export", { kind: "dataset", name: "pt" })).error).toContain("token");
    await call("PUT", "settings/huggingface", { token: "hf_good" });
    expect(await call("GET", "settings/huggingface")).toEqual({ keySet: true, keyHint: "good" });
    await call("PUT", "workspace", {
      sources: [
        { id: "pt", kind: "inline", modality: "text", text: "escreva para ana@example.com", pii: "redact" },
        { id: "theirs", kind: "inline", modality: "text", text: "x", origin: "huggingface:org/set" },
      ],
      mixtures: [],
    });
    expect((await call("POST", "huggingface/export", { kind: "dataset", name: "theirs" })).error).toContain("came from Hugging Face");
    await saveCheckpoint(join(dir, "base", "gpt2.ckpt"), new GPT({ vocab: 256, ctx: 8, dim: 8, heads: 2, layers: 1 }, 1, false), 0, { imported: "C:/models/gpt2" });
    expect((await call("POST", "huggingface/export", { kind: "base", name: "gpt2" })).error).toContain("came from Hugging Face");
    expect((await call("POST", "huggingface/export", { kind: "dataset", name: "pt", repo: "public" })).error).toContain("is public");
    expect((await call("POST", "huggingface/export", { kind: "dataset", name: "pt" })).repo).toBe("ana/pt");
    for (let i = 0; i < 100 && !hub.commits.length; i++) await Bun.sleep(20);
    const { lines } = hub.commits[0]!,
      data = lines.find((l) => l.key === "lfsFile").value;
    expect(data.path).toBe("data/train-00000.jsonl");
    expect(hub.uploaded.get(data.oid)).toContain("escreva para");
    expect(hub.uploaded.get(data.oid)).not.toContain("ana@example.com");
    expect(lines.find((l) => l.key === "file").value.path).toBe("README.md");

    await saveCheckpoint(join(dir, "runs", "r1.ckpt"), new GPT({ vocab: 256, ctx: 8, dim: 8, heads: 2, layers: 1 }, 1, false), 0, { tokenizer: "text/bytes" });
    expect((await call("POST", "huggingface/export", { kind: "run", name: "r1", repo: "r1" })).repo).toBe("ana/r1");
    for (let i = 0; i < 100 && hub.commits.length < 2; i++) await Bun.sleep(20);
    expect(hub.commits[1]!.lines.slice(1).map((l) => l.value.path)).toEqual(["README.md", "config.json", "r1.ckpt", "model.safetensors"]);

    await call("POST", "tokenizer/train", { name: "tk", source: "pt", vocab: 300 });
    expect((await call("POST", "huggingface/export", { kind: "tokenizer", name: "bpe/tk" })).repo).toBe("ana/bpe-tk");
    for (let i = 0; i < 100 && hub.commits.length < 3; i++) await Bun.sleep(20);
    expect(hub.commits[2]!.repo).toBe("ana/bpe-tk");
  } finally {
    s.stop();
    hub.server.stop(true);
    was === undefined ? delete process.env.HF_HUB_URL : (process.env.HF_HUB_URL = was);
  }
});

test("export to Hugging Face: a copy kept from Hugging Face may go out, a streamed one may not", async () => {
  const hub = fakeHub(),
    was = process.env.HF_HUB_URL;
  process.env.HF_HUB_URL = hub.server.url.origin;
  const dir = mkdtempSync(join(tmpdir(), "jabuti-hub-")),
    s = startServer({ auth: false, port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const call = (m: string, p: string, b?: unknown) => fetch(`http://localhost:${s.server.port}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()) as Promise<any>;
  try {
    await Bun.write(join(dir, "copy", "shard-00001.txt"), "hello");
    await call("PUT", "settings/huggingface", { token: "hf_good" });
    await call("PUT", "workspace", {
      sources: [
        { id: "copy", kind: "folder", modality: "text", path: join(dir, "copy"), origin: "huggingface:org/set (default/train, column text)", license: "mit" },
        { id: "live", kind: "huggingface", modality: "text", dataset: "org/set", config: "default", split: "train", column: "text" },
      ],
      mixtures: [],
    });
    expect((await call("POST", "huggingface/export", { kind: "dataset", name: "live" })).error).toContain("came from Hugging Face");
    expect((await call("POST", "huggingface/export", { kind: "dataset", name: "copy" })).repo).toBe("ana/copy");
  } finally {
    s.server.stop(true);
    hub.server.stop(true);
    if (was === undefined) delete process.env.HF_HUB_URL;
    else process.env.HF_HUB_URL = was;
  }
});
