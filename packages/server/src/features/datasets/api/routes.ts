import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  addEntry,
  checkMixtures,
  checkRepo,
  deleteEntry,
  describeSource,
  qualityReport,
  folderSource,
  fromGit,
  fromText,
  entryTotals,
  pageEntries,
  runCode,
  MAX_RUNS,
  loadWorkspace,
  saveDataset,
  readEntry,
  saveWorkspace,
  scrape,
} from "../index.ts";
import type { SourceConfig } from "../domain/source.ts";
import { PRESETS } from "../../bilingual/index.ts";
import { generate } from "../../inference/index.ts";
import { hfCard, hfInfo, hfSample, openParquet, runImport, searchHf, type HfJob, columnReader, popularHf } from "../io/huggingface.ts";
import { generateText, listModels } from "../io/openrouter.ts";
import { getWeights, loadGPT2 } from "../../model/index.ts";
import { ensureTokenizers, get, list, register } from "../../tokenizers/index.ts";
import { saveCheckpoint } from "../../training/index.ts";
import { json, type Ctx } from "../../../context.ts";

/** How to run a finished job again (what POST /api/jobs/retry calls). */
const reruns = new Map<string, () => void>();
let hfQueue: Promise<void> = Promise.resolve(); // tail of the import queue (every import method); one process serves one workspace

/** Register an import as a job and run it after the ones before it. Progress and failure land on the job, which GET /api/jobs lists (and the Operations page shows). */
const enqueue = (c: Ctx, kind: HfJob["kind"], name: string, from: string, run: (j: HfJob) => Promise<void>) => {
  const j: HfJob = {
    id: crypto.randomUUID().slice(0, 8),
    kind,
    name,
    dataset: from,
    state: "queued",
    rows: 0,
    shards: 0,
    bytes: 0,
    filesDone: 0,
    filesTotal: 1,
    column: "",
    startedAt: Date.now(),
    cancel: false,
  };
  c.hfJobs.set(j.id, j);
  c.trackJob(j);
  const exec = () => {
    hfQueue = hfQueue.then(async () => {
      if (j.cancel) return c.untrackJob(j.id); // cancelled while waiting
      j.state = "running";
      try {
        await run(j);
      } catch (e) {
        j.state = "failed";
        j.error = String((e as Error).message ?? e);
      }
      if (j.state === "running") {
        // runImport sets its own final state; a model import or pasted text is too quick or too atomic to stop, so a late cancel does not apply
        const stopped = j.cancel && j.kind !== "model" && j.kind !== "text";
        j.state = stopped ? "cancelled" : "done";
        if (!stopped) j.filesDone = j.filesTotal;
      }
      c.untrackJob(j.id);
      const to = j.kind === "model" ? "/models" : "/datasets";
      if (j.state === "failed") c.notify("error", `Import of "${j.name}" failed`, to, j.error, j.id);
      else if (j.state === "done") j.error ? c.notify("error", `"${j.name}" imported with problems`, to, j.error, j.id) : c.notify("success", `"${j.name}" imported`, to);
    });
  };
  // run it again from the start: a failed or cancelled job goes back in the queue (its run function clears what the last attempt left)
  reruns.set(j.id, () => {
    c.trackJob(j);
    Object.assign(j, { state: "queued", error: undefined, note: undefined, rows: 0, shards: 0, bytes: 0, filesDone: 0, cancel: false, startedAt: Date.now() });
    exec();
  });
  exec();
  return j;
};

/** HTTP routes of the datasets feature; `undefined` means "not mine". */
export const routes =
  (c: Ctx) =>
  async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
    const { workspacePath, baseDir, runsDir, hfJobs, kv, openrouter, names, adapterNames } = c;
    const [method, path] = key.split(" ");
    /** What a saved quality report is good for: the source's settings and, for a folder, its files. */
    const stamp = (x: SourceConfig, es: { count: number; bytes: number } | null) => JSON.stringify([x, es?.count, es?.bytes]);
    const totals = async (x: SourceConfig) => (x.kind === "folder" ? await entryTotals(x.path).catch(() => null) : null); // sizes only: no file is opened
    const savedReport = (x: SourceConfig, es: { count: number; bytes: number } | null) => {
      const saved = JSON.parse(kv().get(`quality.${x.id}`) ?? "null");
      return saved?.stamp === stamp(x, es) ? saved.report : null;
    };
    /** Save generated files as a folder dataset, add it to the workspace and record the outcome on the job. */
    const register = async (j: HfJob, name: string, files: Awaited<ReturnType<typeof scrape>>["files"], failed: { url: string; why: string }[], meta: { license?: string; origin?: string }) => {
      if (!files.length && j.cancel) return; // cancelled before anything was collected: nothing to save
      const out = await saveDataset(name, files, meta);
      const w = await loadWorkspace(workspacePath);
      await saveWorkspace(workspacePath, { ...w, sources: [...w.sources.filter((x) => x.id !== name), out.source] });
      j.shards = out.files;
      j.bytes = out.chars;
      j.rows = out.files;
      if (failed.length) j.error = `${failed.length} failed: ` + failed.map((x) => `${x.url} (${x.why})`).join("; ");
    };
    switch (key) {
      case "GET /api/state": {
        const workspace = await loadWorkspace(workspacePath);
        await ensureTokenizers(workspace.tokenizers);
        return json({
          presets: PRESETS,
          workspace,
          bases: names(baseDir),
          runs: names(runsDir),
          adapters: adapterNames(),
          training: !!c.st.job && !c.st.job.c.done,
          tokenizers: list().map(({ id, modality, vocabSize }) => ({ id, modality, vocabSize })),
        });
      }
      case "POST /api/import": {
        if (!body.licenseOk) throw new Error("confirm that the base model's licence allows your use (commercial use, derivatives)");
        if (!/^[\w.-]+$/.test(body.name)) throw new Error("name: letters, digits, . _ -");
        const { name, dir } = body,
          maxCtx = +body.maxCtx || 1024;
        const j = enqueue(c, "model", name, dir, async (j) => {
          j.filesTotal = 3; // load, tokenizer, save
          const { model } = await loadGPT2(dir, maxCtx);
          j.filesDone = 1;
          mkdirSync(baseDir, { recursive: true });
          const w = await loadWorkspace(workspacePath),
            tid = `bpe/${name}`;
          const hasTok = await Bun.file(join(dir, "vocab.json")).exists();
          if (hasTok) {
            w.tokenizers = [...(w.tokenizers ?? []).filter((t) => t.id !== tid), { id: tid, kind: "bpe", dir }];
            await saveWorkspace(workspacePath, w);
          }
          j.filesDone = 2;
          await saveCheckpoint(join(baseDir, `${name}.ckpt`), model, 0, { tokenizer: hasTok ? tid : null, imported: dir });
          j.rows = getWeights(model).length; // parameters
        });
        return json({ id: j.id });
      }
      case "GET /api/datasets": {
        // per-source summary: entries and size for folders
        const w = await loadWorkspace(workspacePath);
        return json(
          await Promise.all(
            w.sources.map(async (x) => {
              const es = await totals(x);
              return {
                id: x.id,
                kind: x.kind,
                modality: x.modality,
                license: x.license ?? null,
                origin: x.origin ?? null,
                dedup: !!x.dedup,
                entries: es?.count ?? null,
                bytes: es?.bytes ?? null,
                score: savedReport(x, es)?.score ?? null,
              };
            }),
          ),
        );
      }
      case "GET /api/settings/openrouter": {
        // never returns the key itself, only whether one is stored and its last 4 characters
        const { apiKey, model } = openrouter();
        return json({ keySet: !!apiKey, keyHint: apiKey ? apiKey.slice(-4) : "", model });
      }
      case "GET /api/settings/openrouter/models":
        return json({ models: await listModels() });
      case "PUT /api/settings/openrouter": {
        if (typeof body.apiKey === "string") kv().set("openrouter.key", body.apiKey.trim()); // "" removes it; omit to keep the stored key
        if (typeof body.model === "string") kv().set("openrouter.model", body.model.trim());
        return json({ ok: true });
      }
      case "POST /api/datasets/openrouter": {
        // have a model write the documents of a new dataset
        const name = String(body.name ?? "").trim(),
          saved = openrouter(),
          model = String(body.model ?? "").trim() || saved.model;
        if (!String(body.instruction ?? "").trim()) throw new Error("describe what the documents should be about");
        const j = enqueue(c, "openrouter", name, model, async (j) => {
          const { files, failed } = await generateText({
            apiKey: saved.apiKey,
            model,
            instruction: String(body.instruction),
            count: +body.count || 10,
            temperature: body.temperature === undefined ? undefined : +body.temperature,
            onProgress: (d, t) => {
              j.filesDone = d;
              j.filesTotal = t;
            },
            cancelled: () => j.cancel,
          });
          await register(j, name, files, failed, { license: String(body.license ?? "").trim() || "synthetic", origin: `openrouter:${model}` });
        });
        return json({ id: j.id });
      }
      case "GET /api/huggingface/popular":
        return json(await popularHf());
      case "GET /api/huggingface/search":
        return json(await searchHf(String(q.get("q") ?? "")));
      case "GET /api/huggingface/card":
        return json(await hfCard(String(q.get("dataset") ?? "")));
      case "GET /api/huggingface/sample": {
        const s = (await loadWorkspace(workspacePath)).sources.find((x) => x.id === q.get("source"));
        if (s?.kind !== "huggingface") throw new Error("not a streamed Hugging Face dataset");
        return json({ rows: await hfSample(s) });
      }
      case "GET /api/huggingface/info":
        return json(await hfInfo(String(q.get("dataset") ?? "")));
      case "POST /api/datasets/huggingface": {
        // start copying a split's text into shard files in the background; poll GET /api/jobs
        const name = String(body.name ?? "").trim(),
          id = String(body.dataset ?? "").trim(),
          w = await loadWorkspace(workspacePath);
        const { dir, source } = folderSource(name, { license: String(body.license ?? "").trim() || undefined, origin: `huggingface:${id}` });
        // `replace`: a streamed dataset becomes a copy once the copy is done (until then it keeps streaming)
        const prev = body.replace ? w.sources.find((x) => x.id === name && x.kind === "huggingface") : undefined;
        if (body.replace && !prev) throw new Error("only a streamed Hugging Face dataset can be replaced by a copy");
        if (!prev && w.sources.some((x) => x.id === name)) throw new Error(`a dataset named "${name}" already exists: pick another name`);
        if (existsSync(dir)) {
          // a folder no dataset points at: the leftover of an import that stopped before writing anything is empty and safe to reuse; anything else is not ours to delete
          if (readdirSync(dir).length) throw new Error(`the folder ${dir} already exists but is not a dataset in the workspace: delete it or pick another name`);
          rmSync(dir, { recursive: true });
        }
        const info = await hfInfo(id),
          sp = info.splits.find((x) => x.config === (body.config ?? x.config) && x.split === (body.split ?? "train")) ?? info.splits.find((x) => x.config === (body.config ?? x.config));
        if (!sp) throw new Error("no such config or split");
        if (body.stream) {
          // nothing to copy: check the column exists now, so a mistake shows here and not when a run starts
          const { column } = columnReader(await openParquet(sp.files[0]!), String(body.column ?? "").trim(), sp.files[0]!.filename);
          const cur = await loadWorkspace(workspacePath);
          await saveWorkspace(workspacePath, {
            ...cur,
            sources: [
              ...cur.sources,
              {
                id: name,
                kind: "huggingface",
                modality: "text",
                dataset: id,
                config: sp.config,
                split: sp.split,
                column,
                license: source.license,
                origin: `huggingface:${id} (${sp.config}/${sp.split}, column ${column})`,
              },
            ],
          });
          return json({ id: name, bytes: 0, files: sp.files.length });
        }
        const hjob = enqueue(c, "huggingface", name, id, async (j) => {
          rmSync(dir, { recursive: true, force: true }); // a retry starts clean: the shards of the failed attempt would otherwise be duplicated
          await runImport(j, { files: sp.files, dir, column: j.column || undefined, maxRows: +body.maxRows || undefined });
          if (!j.shards) {
            rmSync(dir, { recursive: true, force: true });
            return;
          } // nothing written (failed early or cancelled at once): no dataset to register, and no empty folder left to block the name
          const cur = await loadWorkspace(workspacePath);
          await saveWorkspace(workspacePath, {
            ...cur,
            sources: [
              ...cur.sources.filter((x) => x.id !== name),
              {
                ...source,
                origin: `huggingface:${id} (${sp.config}/${sp.split}, column ${j.column})`,
                ...(prev?.dedup ? { dedup: true } : {}),
                ...(prev?.nearDedup ? { nearDedup: prev.nearDedup } : {}),
              },
            ],
          });
        });
        hjob.filesTotal = sp.files.length;
        hjob.column = String(body.column ?? "");
        return json({ id: hjob.id, bytes: sp.bytes, files: sp.files.length });
      }
      case "POST /api/datasets/stream": {
        // a copy made from Hugging Face goes back to being read from there: its local files are deleted (they can be copied again)
        const name = String(body.name ?? ""),
          w = await loadWorkspace(workspacePath),
          s = w.sources.find((x) => x.id === name),
          m = s?.kind === "folder" ? s.origin?.match(/^huggingface:(\S+) \(([^/]+)\/(\w+), column (.+)\)$/) : null;
        if (!s || !m) throw new Error("only a dataset copied from Hugging Face can be switched to streaming");
        const { dir } = folderSource(name);
        const { path: _p, ...keep } = s as typeof s & { path?: string };
        await saveWorkspace(workspacePath, {
          ...w,
          sources: w.sources.map((x) => (x.id === name ? ({ ...keep, kind: "huggingface", modality: "text", dataset: m[1]!, config: m[2]!, split: m[3]!, column: m[4]! } as typeof s) : x)),
        });
        if ("path" in s && s.path === dir) rmSync(dir, { recursive: true, force: true }); // only a folder this server made
        return json({ id: name });
      }
      case "GET /api/jobs":
        return json(
          [...hfJobs.values()]
            .map(({ cancel: _c, ...j }) => j)
            .sort((a, b) => b.startedAt - a.startedAt)
            .slice(0, 20),
        );
      case "POST /api/jobs/retry": {
        const j = hfJobs.get(String(q.get("id")));
        if (!j) throw new Error("no such job");
        if (j.state !== "failed" && j.state !== "cancelled") throw new Error("only a failed or cancelled import can be retried");
        reruns.get(j.id)!();
        return json({ ok: true });
      }
      case "DELETE /api/jobs": {
        const j = hfJobs.get(String(q.get("id")));
        if (!j) throw new Error("no such job");
        if (j.state === "queued") {
          j.cancel = true;
          j.state = "cancelled";
        } else if (j.state === "running") j.cancel = true;
        else {
          hfJobs.delete(j.id);
          reruns.delete(j.id);
        }
        return json({ ok: true });
      }
      case "POST /api/datasets/synthetic/preview": {
        const out: string[] = [];
        for await (const s of runCode(String(body.code ?? ""), 3)) out.push(s.slice(0, 2000));
        return json({ rows: out });
      }
      case "POST /api/datasets/synthetic": {
        // add a synthetic source, or (`replace`) change the code and runs of one. The first run is tried now, so a mistake shows here and not when training starts
        const name = String(body.name ?? "").trim(),
          code = String(body.code ?? ""),
          count = Number(body.count);
        if (!(Number.isInteger(count) && count >= 1 && count <= MAX_RUNS)) throw new Error(`runs: a whole number from 1 to ${MAX_RUNS}`);
        folderSource(name); // the same rules for names
        for await (const s of runCode(code, 1)) if (!s) throw new Error("the code returned nothing: return a string from it");
        const w = await loadWorkspace(workspacePath),
          prev = w.sources.find((x) => x.id === name);
        if (body.replace ? prev?.kind !== "synthetic" : prev) throw new Error(body.replace ? "not a synthetic dataset" : `a dataset named "${name}" already exists: pick another name`);
        const source = {
          ...prev,
          id: name,
          kind: "synthetic" as const,
          modality: "text" as const,
          code,
          count,
          ...(prev ? {} : { license: String(body.license ?? "").trim() || undefined, origin: "javascript" }),
        };
        await saveWorkspace(workspacePath, { ...w, sources: prev ? w.sources.map((x) => (x.id === name ? source : x)) : [...w.sources, source] });
        return json({ id: name });
      }
      case "POST /api/datasets/scrape":
      case "POST /api/datasets/text":
      case "POST /api/datasets/git": {
        // generate a dataset: files under storage/datasets/<name>, registered as a folder source
        const kind = path.split("/").pop()!,
          name = String(body.name ?? "").trim();
        if (kind === "git" && body.stream) {
          // nothing is copied: only check now that the repository answers
          const url = String(body.url ?? "").trim(),
            w = await loadWorkspace(workspacePath);
          const { source } = folderSource(name); // the same rules for names
          if (w.sources.some((x) => x.id === source.id)) throw new Error(`a dataset named "${name}" already exists: pick another name`);
          await checkRepo(url);
          await saveWorkspace(workspacePath, {
            ...w,
            sources: [...w.sources, { id: name, kind: "git", modality: "text", url, license: String(body.license ?? "").trim() || undefined, origin: url }],
          });
          return json({ id: name, stream: true });
        }
        const j = enqueue(
          c,
          kind as HfJob["kind"],
          name,
          kind === "text"
            ? "pasted text"
            : String(body.url ?? body.urls ?? "")
                .trim()
                .split(/\s+/)[0],
          async (j) => {
            let files: Awaited<ReturnType<typeof scrape>>["files"],
              failed: { url: string; why: string }[] = [],
              origin: string | undefined;
            if (kind === "scrape") {
              const urls = String(body.urls ?? "")
                .split(/\s+/)
                .filter(Boolean);
              ({ files, failed } = await scrape(urls, {
                limit: +body.limit || undefined,
                onProgress: (d, t) => {
                  j.filesDone = d;
                  j.filesTotal = t;
                },
                cancelled: () => j.cancel,
              }));
              origin = urls[0];
            } else if (kind === "git") ((files = await fromGit(String(body.url ?? "").trim(), { cancelled: () => j.cancel })), (origin = String(body.url).trim()));
            else files = fromText(String(body.text ?? ""));
            await register(j, name, files, failed, { license: String(body.license ?? "").trim() || undefined, origin });
          },
        );
        return json({ id: j.id });
      }
      case "GET /api/entries":
      case "GET /api/entries/view":
      case "POST /api/entries":
      case "DELETE /api/entries": {
        // entries = the files of a folder source
        const id = String(q.get("source") ?? body?.source ?? ""),
          src = (await loadWorkspace(workspacePath)).sources.find((x) => x.id === id);
        if (!src || src.kind !== "folder") throw new Error("entries are only available for folder sources");
        if (method === "GET")
          return path.endsWith("/view")
            ? json({ text: await readEntry(src.path, String(q.get("name"))) })
            : json(await pageEntries(src.path, { offset: +(q.get("offset") ?? 0), limit: +(q.get("limit") ?? 50), q: q.get("q") ?? "" }));
        if (method === "POST") return json({ name: await addEntry(src.path, String(body.text ?? ""), body.name) });
        await deleteEntry(src.path, String(q.get("name")));
        return json({ ok: true });
      }
      case "PUT /api/workspace": {
        const bad = checkMixtures(body.mixtures ?? []);
        if (bad) return json({ error: bad }, 400);
        await saveWorkspace(workspacePath, body);
        return json({ ok: true });
      }
      case "GET /api/datasets/report": {
        const cfg = (await loadWorkspace(workspacePath)).sources.find((s) => s.id === q.get("source"));
        if (!cfg) return json({ error: "unknown source" }, 404);
        const es = await totals(cfg), // before reading: files changed during the check make the report stale
          report = await qualityReport(cfg);
        kv().set(`quality.${cfg.id}`, JSON.stringify({ stamp: stamp(cfg, es), report }));
        return json(report);
      }
      case "GET /api/datasets/report/saved": {
        const cfg = (await loadWorkspace(workspacePath)).sources.find((s) => s.id === q.get("source"));
        return json({ report: cfg ? savedReport(cfg, await totals(cfg)) : null });
      }
      case "GET /api/describe": {
        const cfg = (await loadWorkspace(workspacePath)).sources.find((s) => s.id === q.get("source"));
        return cfg ? json(await describeSource(cfg, q.get("tokenizer")!)) : json({ error: "unknown source" }, 404);
      }
    }
  };
