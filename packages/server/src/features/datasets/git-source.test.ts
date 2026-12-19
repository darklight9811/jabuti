import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSource } from "./index.ts";

/** git's smart HTTP protocol, enough to clone from: no network needed. */
const serve = (dir: string) =>
  Bun.serve({
    port: 0,
    async fetch(req) {
      const advertise = req.method === "GET",
        raw = new Uint8Array(await req.arrayBuffer()),
        body = req.headers.get("content-encoding") === "gzip" ? Bun.gunzipSync(raw) : raw,
        p = Bun.spawnSync(["git", "upload-pack", "--stateless-rpc", ...(advertise ? ["--advertise-refs"] : []), dir], { stdin: body }),
        head = advertise ? "001e# service=git-upload-pack\n0000" : "";
      return new Response(new Blob([head, new Uint8Array(p.stdout)]), { headers: { "content-type": `application/x-git-upload-pack-${advertise ? "advertisement" : "result"}` } });
    },
  });

test("a git source is cloned when it is read, and sees new commits", async () => {
  const dir = mkdtempSync(join(tmpdir(), "git-src-"));
  const git = (...a: string[]) => Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...a]);
  const commit = (text: string) => (writeFileSync(join(dir, "a.md"), text), git("add", "a.md"), git("commit", "-qm", "c"));
  git("init", "-q");
  commit("um");
  const server = serve(dir);
  const read = async () => {
    const out: string[] = [];
    for await (const s of openSource({ id: "r", kind: "git", modality: "text", url: server.url.origin }).samples()) out.push(s.raw as string);
    return out;
  };
  try {
    expect(await read()).toEqual(["# file: a.md\num"]);
    commit("dois");
    expect(await read()).toEqual(["# file: a.md\ndois"]);
  } finally {
    server.stop(true);
  }
});
