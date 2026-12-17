import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { addEntry, deleteEntry, describeSource, folderSource, fromGit, fromText, listEntries, loadWorkspace, saveDataset, readEntry, saveWorkspace, scrape } from "../index.ts";
import { PRESETS } from "../../bilingual/index.ts";
import { generate } from "../../inference/index.ts";
import { hfInfo, runImport, searchHf, type HfJob } from "../io/huggingface.ts";
import { generateText } from "../io/openrouter.ts";
import { getWeights, loadGPT2 } from "../../model/index.ts";
import { ensureTokenizers, get, list, register } from "../../tokenizers/index.ts";
import { saveCheckpoint } from "../../training/index.ts";
import { json, type Ctx } from "../../../context.ts";

let hfQueue: Promise<void> = Promise.resolve(); // tail of the Hugging Face import queue; one process serves one workspace

/** HTTP routes of the datasets feature; `undefined` means "not mine". */
export const routes = (c: Ctx) => async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
  const { workspacePath, baseDir, runsDir, hfJobs, kv, openrouter, names, adapterNames } = c;
  const [method, path] = key.split(" ");
  switch (key) {
    case "GET /api/state": {
        const workspace = await loadWorkspace(workspacePath);
        await ensureTokenizers(workspace.tokenizers);
        return json({ presets: PRESETS, workspace, bases: names(baseDir), runs: names(runsDir), adapters: adapterNames(), tokenizers: list().map(({ id, modality, vocabSize }) => ({ id, modality, vocabSize })) });
      }
    case "POST /api/import": {
        if (!body.licenseOk) throw new Error("confirm that the base model's licence allows your use (commercial use, derivatives)");
        if (!/^[\w.-]+$/.test(body.name)) throw new Error("name: letters, digits, . _ -");
        const { model, config } = await loadGPT2(body.dir, +body.maxCtx || 1024);
        mkdirSync(baseDir, { recursive: true });
        const w = await loadWorkspace(workspacePath), tid = `bpe/${body.name}`;
        const hasTok = await Bun.file(join(body.dir, "vocab.json")).exists();
        if (hasTok) { w.tokenizers = [...(w.tokenizers ?? []).filter((t) => t.id !== tid), { id: tid, kind: "bpe", dir: body.dir }]; await saveWorkspace(workspacePath, w); }
        await saveCheckpoint(join(baseDir, `${body.name}.ckpt`), model, 0, { tokenizer: hasTok ? tid : null, imported: body.dir });
        return json({ cfg: model.cfg, params: getWeights(model).length, tokenizer: hasTok ? tid : null, arch: config.model_type ?? "gpt2" });
      }
    case "GET /api/datasets": { // per-source summary: entries and size for folders
        const w = await loadWorkspace(workspacePath);
        return json(await Promise.all(w.sources.map(async (x) => {
          const es = x.kind === "folder" ? await listEntries(x.path).catch(() => null) : null;
          return { id: x.id, kind: x.kind, modality: x.modality, license: x.license ?? null, origin: x.origin ?? null, dedup: !!x.dedup, entries: es?.length ?? null, bytes: es ? es.reduce((n, e) => n + e.bytes, 0) : null };
        })));
      }
    case "GET /api/settings/openrouter": { // never returns the key itself, only whether one is stored and its last 4 characters
        const { apiKey, model } = openrouter();
        return json({ keySet: !!apiKey, keyHint: apiKey ? apiKey.slice(-4) : "", model });
      }
    case "PUT /api/settings/openrouter": {
        if (typeof body.apiKey === "string") kv().set("openrouter.key", body.apiKey.trim()); // "" removes it; omit to keep the stored key
        if (typeof body.model === "string") kv().set("openrouter.model", body.model.trim());
        return json({ ok: true });
      }
    case "POST /api/datasets/openrouter": { // have a model write the documents of a new dataset
        const name = String(body.name ?? "").trim(), saved = openrouter(), model = String(body.model ?? "").trim() || saved.model;
        if (!String(body.instruction ?? "").trim()) throw new Error("describe what the documents should be about");
        const { files, failed } = await generateText({ apiKey: saved.apiKey, model, instruction: String(body.instruction), count: +body.count || 10, temperature: body.temperature === undefined ? undefined : +body.temperature });
        const out = await saveDataset(name, files, { license: String(body.license ?? "").trim() || "synthetic", origin: `openrouter:${model}` });
        const w = await loadWorkspace(workspacePath);
        await saveWorkspace(workspacePath, { ...w, sources: [...w.sources.filter((x) => x.id !== name), out.source] });
        return json({ id: name, files: out.files, chars: out.chars, failed });
      }
    case "GET /api/huggingface/search": return json(await searchHf(String(q.get("q") ?? "")));
    case "GET /api/huggingface/info": return json(await hfInfo(String(q.get("dataset") ?? "")));
    case "POST /api/datasets/huggingface": { // start copying a split's text into shard files in the background; poll GET /api/jobs
        const name = String(body.name ?? "").trim(), id = String(body.dataset ?? "").trim(), w = await loadWorkspace(workspacePath);
        const { dir, source } = folderSource(name, { license: String(body.license ?? "").trim() || undefined, origin: `huggingface:${id}` });
        if (w.sources.some((x) => x.id === name) || existsSync(dir)) throw new Error(`a dataset named "${name}" already exists: pick another name`);
        const info = await hfInfo(id), sp = info.splits.find((x) => x.config === (body.config ?? x.config) && x.split === (body.split ?? "train")) ?? info.splits.find((x) => x.config === (body.config ?? x.config));
        if (!sp) throw new Error("no such config or split");
        const hjob: HfJob = { id: crypto.randomUUID().slice(0, 8), name, dataset: id, state: "queued", rows: 0, shards: 0, bytes: 0, filesDone: 0, filesTotal: sp.files.length, column: String(body.column ?? ""), startedAt: Date.now(), cancel: false };
        hfJobs.set(hjob.id, hjob);
        hfQueue = hfQueue.then(async () => { // one import at a time, in the order they were started
          if (hjob.cancel) return; // cancelled while waiting
          hjob.state = "running";
          await runImport(hjob, { files: sp.files, dir, column: hjob.column || undefined, maxRows: +body.maxRows || undefined });
          if (!hjob.shards) return; // nothing written (failed early or cancelled at once): no dataset to register
          const cur = await loadWorkspace(workspacePath);
          await saveWorkspace(workspacePath, { ...cur, sources: [...cur.sources.filter((x) => x.id !== name), { ...source, origin: `huggingface:${id} (${sp.config}/${sp.split}, column ${hjob.column})` }] });
        }).catch(() => {}); // runImport records its own failure; this keeps one bad job from stalling the queue
        return json({ id: hjob.id, bytes: sp.bytes, files: sp.files.length });
      }
    case "GET /api/jobs": return json([...hfJobs.values()].map(({ cancel: _c, ...j }) => j).sort((a, b) => b.startedAt - a.startedAt).slice(0, 20));
    case "DELETE /api/jobs": { const j = hfJobs.get(String(q.get("id"))); if (!j) throw new Error("no such job"); if (j.state === "queued") { j.cancel = true; j.state = "cancelled"; } else if (j.state === "running") j.cancel = true; else hfJobs.delete(j.id); return json({ ok: true }); }
    case "POST /api/datasets/scrape":
    case "POST /api/datasets/text":
    case "POST /api/datasets/git": { // generate a dataset: files under storage/datasets/<name>, registered as a folder source
        const kind = path.split("/").pop()!, name = String(body.name ?? "").trim();
        let files: Awaited<ReturnType<typeof scrape>>["files"], failed: { url: string; why: string }[] = [], origin: string | undefined;
        if (kind === "scrape") { const urls = String(body.urls ?? "").split(/\s+/).filter(Boolean); ({ files, failed } = await scrape(urls, { limit: +body.limit || undefined })); origin = urls[0]; }
        else if (kind === "git") files = await fromGit(String(body.url ?? "").trim()), origin = String(body.url).trim();
        else files = fromText(String(body.text ?? ""));
        const out = await saveDataset(name, files, { license: String(body.license ?? "").trim() || undefined, origin });
        const w = await loadWorkspace(workspacePath);
        await saveWorkspace(workspacePath, { ...w, sources: [...w.sources.filter((x) => x.id !== name), out.source] });
        return json({ id: name, files: out.files, chars: out.chars, failed });
      }
    case "GET /api/entries":
    case "GET /api/entries/view":
    case "POST /api/entries":
    case "DELETE /api/entries": { // entries = the files of a folder source
        const id = String(q.get("source") ?? body?.source ?? ""), src = (await loadWorkspace(workspacePath)).sources.find((x) => x.id === id);
        if (!src || src.kind !== "folder") throw new Error("entries are only available for folder sources");
        if (method === "GET") return path.endsWith("/view") ? json({ text: await readEntry(src.path, String(q.get("name"))) }) : json(await listEntries(src.path));
        if (method === "POST") return json({ name: await addEntry(src.path, String(body.text ?? ""), body.name) });
        await deleteEntry(src.path, String(q.get("name"))); return json({ ok: true });
      }
    case "PUT /api/workspace": await saveWorkspace(workspacePath, body); return json({ ok: true });
    case "GET /api/describe": {
        const cfg = (await loadWorkspace(workspacePath)).sources.find((s) => s.id === q.get("source"));
        return cfg ? json(await describeSource(cfg, q.get("tokenizer")!)) : json({ error: "unknown source" }, 404);
      }
  }
};
