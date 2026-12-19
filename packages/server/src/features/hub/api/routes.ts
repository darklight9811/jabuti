import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collect, commit, ensureRepo, repoType, type Kind } from "../index.ts";
import { json, type Ctx } from "../../../context.ts";

/** HTTP routes of the hub feature (export to Hugging Face); `undefined` means "not mine". */
export const routes =
  (c: Ctx) =>
  async (key: string, _q: URLSearchParams, body: any): Promise<Response | undefined> => {
    const token = () => c.kv().get("hf.token") ?? "";
    switch (key) {
      case "GET /api/settings/huggingface": // never the token itself, only whether there is one and its last 4 characters
        return json({ keySet: !!token(), keyHint: token().slice(-4) });
      case "PUT /api/settings/huggingface":
        c.kv().set("hf.token", String(body.token ?? "").trim()); // "" removes it
        return json({ ok: true });
      case "POST /api/huggingface/export": {
        if (!token()) throw new Error("add a Hugging Face token with write access first");
        const kind = body.kind as Kind,
          name = String(body.name ?? ""),
          files = await collect(c, kind, name),
          type = repoType(kind),
          // private unless the caller says otherwise in so many words
          repo = await ensureRepo(token(), type, String(body.repo ?? "").trim() || name.replace(/[^\w.-]+/g, "-"), body.private !== false);
        const tmp = mkdtempSync(join(tmpdir(), "jabuti-export-")),
          to = type === "dataset" ? "/datasets" : kind === "tokenizer" ? "/tokenizers" : "/models";
        // a big upload outlives any request: the answer is the address, a notification says how it ended
        void (async () => {
          try {
            await commit(token(), type, repo.id, await files(tmp), `Export ${name} from jabuti`);
            c.notify("success", `"${name}" exported to Hugging Face`, to, repo.url);
          } catch (e) {
            c.notify("error", `Export of "${name}" to Hugging Face failed`, to, String((e as Error).message ?? e));
          } finally {
            rmSync(tmp, { recursive: true, force: true });
          }
        })();
        return json({ repo: repo.id, url: repo.url });
      }
    }
  };
