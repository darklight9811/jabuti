import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_GATE, gateCheck, loadDb } from "../../evals/index.ts";
import { mergeLora, readAdapter } from "../index.ts";
import { get } from "../../tokenizers/index.ts";
import { saveCheckpoint } from "../../training/index.ts";
import { json, type Ctx } from "../../../context.ts";

/** HTTP routes of the model feature; `undefined` means "not mine". */
export const routes =
  (c: Ctx) =>
  async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
    const { baseDir, runsDir, evalsDir, dbPath, adaptersDir, modelFor } = c;
    switch (key) {
      case "GET /api/models": {
        // every model you can use, from the file headers only (no weights are loaded)
        const head = async (file: string) => {
          const f = Bun.file(file),
            text = await f.slice(0, 16384).text(),
            nl = text.indexOf("\n");
          if (nl < 0) return null;
          try {
            return { h: JSON.parse(text.slice(0, nl)) as Record<string, any>, size: f.size, headBytes: new TextEncoder().encode(text.slice(0, nl + 1)).length };
          } catch {
            return null;
          }
        };
        const rows = async (dir: string, ext: string, kind: "run" | "base" | "adapter") => {
          let files: string[] = [];
          try {
            files = readdirSync(dir).filter((f) => f.endsWith(ext));
          } catch {
            /* none yet */
          }
          return (
            await Promise.all(
              files.map(async (f) => {
                const file = join(dir, f),
                  x = await head(file);
                if (!x) return null;
                const { cfg, step, tokenizer, quant, n, base, imported, mergedFrom } = x.h,
                  lora = cfg?.lora;
                return {
                  name: f.slice(0, -ext.length),
                  kind,
                  bytes: x.size,
                  at: statSync(file).mtimeMs,
                  step: +step || 0,
                  tokenizer: tokenizer ? String(tokenizer) : null,
                  quantized: quant === "int8",
                  params: kind === "adapter" ? null : quant === "int8" ? +n : Math.floor((x.size - x.headBytes) / 4),
                  cfg: cfg ? { vocab: cfg.vocab, ctx: cfg.ctx, dim: cfg.dim, heads: cfg.heads, layers: cfg.layers } : null,
                  rank: lora?.rank ?? null,
                  base: base ? String(base) : null,
                  origin: imported ? `imported from ${imported}` : mergedFrom ? `merged from adapter ${mergedFrom}` : null,
                };
              }),
            )
          ).filter((r) => r !== null);
        };
        const all = [...(await rows(runsDir, ".ckpt", "run")), ...(await rows(baseDir, ".ckpt", "base")), ...(await rows(adaptersDir, ".adapter", "adapter"))];
        return json(all.map((m) => ({ ...m, usedBy: m.kind === "base" ? all.filter((x) => x.kind === "adapter" && x.base === `base:${m.name}`).map((x) => x.name) : [] })).sort((x, y) => y.at - x.at));
      }
      case "DELETE /api/base": {
        // a base model file; adapters made on it stop working
        const name = String(q.get("name") ?? ""),
          file = join(baseDir, `${name}.ckpt`);
        if (!/^[\w.-]+$/.test(name) || !existsSync(file)) throw new Error("no such base model");
        unlinkSync(file);
        return json({ ok: true });
      }
      case "POST /api/model/rename": {
        // same file, new name; evaluation results recorded under the old name are not carried over
        const { kind, name, to } = body,
          dir = kind === "adapter" ? adaptersDir : kind === "base" ? baseDir : kind === "run" ? runsDir : null,
          ext = kind === "adapter" ? ".adapter" : ".ckpt";
        if (!dir || !/^[\w.-]+$/.test(name) || !/^[\w.-]+$/.test(to)) throw new Error("name: letters, digits, . _ -");
        const from = join(dir, name + ext),
          dest = join(dir, to + ext);
        if (!existsSync(from)) throw new Error("no such model");
        if (existsSync(dest)) throw new Error(`a ${kind === "adapter" ? "adapter" : "model"} named "${to}" already exists`);
        if (kind === "base")
          for (const f of existsSync(adaptersDir) ? readdirSync(adaptersDir) : []) {
            // adapters point at their base by name
            const text = await Bun.file(join(adaptersDir, f)).slice(0, 16384).text();
            try {
              if (JSON.parse(text.slice(0, text.indexOf("\n"))).base === `base:${name}`)
                throw new Error(`adapter "${f.replace(/\.adapter$/, "")}" is built on this base model: rename or delete it first`);
            } catch (e) {
              if (String((e as Error).message).startsWith("adapter ")) throw e;
            }
          }
        renameSync(from, dest);
        return json({ ok: true });
      }
      case "POST /api/adapter/merge": {
        if (await Bun.file(join(evalsDir, "safety", "gate.json")).exists()) {
          // gate configured = promotion needs a passing safety result
          const g = gateCheck(
            (await loadDb(dbPath)).results.filter((r) => r.ckpt === `adapter:${body.adapter}`),
            { ...DEFAULT_GATE, ...(await Bun.file(join(evalsDir, "safety", "gate.json")).json()) },
          );
          if (!g.pass) throw new Error(`release gate blocked: ${g.failures.join("; ")}`);
        }
        if (!/^[\w.-]+$/.test(body.name)) throw new Error("name: letters, digits, . _ -");
        const { model, tokenizer } = await modelFor(`adapter:${body.adapter}`),
          merged = mergeLora(model);
        await saveCheckpoint(join(baseDir, `${body.name}.ckpt`), merged, 0, { tokenizer, mergedFrom: body.adapter });
        return json({ base: body.name });
      }
      case "POST /api/adapter/import": {
        mkdirSync(adaptersDir, { recursive: true });
        const name = String(body.path)
          .split(/[\\/]/)
          .pop()!
          .replace(/\.adapter$/, "");
        await readAdapter(body.path); // must parse
        copyFileSync(body.path, join(adaptersDir, `${name}.adapter`));
        return json({ name });
      }
      case "GET /api/model/download": {
        // export a model file as it is on disk (a trained run, a base model or an adapter)
        const name = String(q.get("name") ?? ""),
          kind = q.get("kind");
        if (!/^[\w.-]+$/.test(name) || (kind !== "run" && kind !== "base" && kind !== "adapter")) throw new Error("bad model name or kind");
        const file = kind === "adapter" ? join(adaptersDir, `${name}.adapter`) : kind === "base" ? join(baseDir, `${name}.ckpt`) : join(runsDir, `${name}.ckpt`);
        if (!existsSync(file)) throw new Error("no such model");
        return new Response(Bun.file(file), { headers: { "content-disposition": `attachment; filename="${name}${kind === "adapter" ? ".adapter" : ".ckpt"}"` } });
      }
      case "GET /api/adapter/download": {
        const name = q.get("name")!;
        if (!/^[\w.-]+$/.test(name)) throw new Error("bad name");
        return new Response(Bun.file(join(adaptersDir, `${name}.adapter`)), { headers: { "content-disposition": `attachment; filename="${name}.adapter"` } });
      }
    }
  };
