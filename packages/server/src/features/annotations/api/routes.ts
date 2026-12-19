import { join } from "node:path";
import { loadWorkspace, saveWorkspace } from "../../datasets/index.ts";
import { loadDb, record } from "../../evals/index.ts";
import * as ann from "../index.ts";
import { generate } from "../../inference/index.ts";
import { get, list } from "../../tokenizers/index.ts";
import { json, type Ctx } from "../../../context.ts";

/** HTTP routes of the annotations feature; `undefined` means "not mine". */
/** How many of each kind the page lists (newest first); the browser rendered every item before. */
const SHOWN = 200;

export const routes =
  (c: Ctx) =>
  async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
    const { workspacePath, root, evalsDir, annPath, withAnn, seed, modelFor } = c;
    const [method, path] = key.split(" ");
    switch (key) {
      case "GET /api/ann": {
        const db = await ann.loadDb(annPath);
        return json({
          summary: ann.summary(db),
          categories: ann.CATEGORIES,
          instructions: db.instructions.slice(-SHOWN).reverse(),
          preferences: db.preferences.slice(-SHOWN).reverse(),
          redteam: db.redteam.slice(-SHOWN).reverse(),
        }); // the newest ones only; summary holds the true counts
      }
      case "DELETE /api/ann/item": {
        // drop one instruction, preference or red-team record
        const kind = String(q.get("kind")),
          id = String(q.get("id")),
          list = { instructions: "instructions", preferences: "preferences", redteam: "redteam" }[kind] as "instructions" | "preferences" | "redteam" | undefined;
        if (!list) throw new Error("kind: instructions, preferences or redteam");
        return json(
          await withAnn((db) => {
            const n = db[list].length;
            (db[list] as { id: string }[]) = (db[list] as { id: string }[]).filter((x) => x.id !== id);
            if (db[list].length === n) throw new Error("no such item");
            return { ok: true };
          }),
        );
      }
      case "POST /api/ann/instruction":
        return json(await withAnn((db) => ann.addInstruction(db, body)));
      case "POST /api/ann/review":
        return json(await withAnn((db) => ann.review(db, body.id, { reviewer: body.reviewer, verdict: body.verdict, note: body.note ?? "" })));
      case "POST /api/ann/pref":
        return json(await withAnn((db) => ann.addPreference(db, body)));
      case "POST /api/ann/redteam":
        return json(await withAnn((db) => ann.addRedTeam(db, body)));
      case "POST /api/ann/pair": {
        const c = await modelFor(body.ckpt),
          tok = get(c.tokenizer),
          p = tok.encode(body.prompt);
        const out = (seed: number) => tok.decode(generate(c.model, p, { n: 80, temperature: 0.9, topK: 40, seed }));
        return json({ a: out(1), b: out(2) });
      }
      case "GET /api/ann/language": {
        // language-ID consistency problems per item
        const db = await ann.loadDb(annPath);
        return json(db.instructions.map((i) => ({ id: i.id, prompt: i.prompt.slice(0, 80), problems: ann.checkLanguage(i, db.instructions) })).filter((x) => x.problems.length));
      }
      case "POST /api/ann/language-eval": {
        // approved, consistent items -> evals/pt-langmatch.jsonl
        const items = ann.languageEvalItems((await ann.loadDb(annPath)).instructions);
        if (!items.length) throw new Error("no approved, language-consistent instructions yet");
        await Bun.write(join(evalsDir, "pt/langmatch.jsonl"), items.map((x) => JSON.stringify(x)).join("\n") + "\n");
        return json({ task: "pt/langmatch", items: items.length });
      }
      case "POST /api/ann/export": {
        const db = await ann.loadDb(annPath),
          dir = join(root, "annotations", "export");
        await Bun.write(join(dir, "instructions.txt"), ann.exportInstructions(db));
        await Bun.write(join(root, "annotations", "preferences", "preferences.jsonl"), db.preferences.map((p) => JSON.stringify(p)).join("\n"));
        const w = await loadWorkspace(workspacePath);
        w.sources = [...w.sources.filter((x) => x.id !== "instructions"), { id: "instructions", kind: "folder", modality: "text", path: dir, license: "contributor-agreement", origin: "annotators" }];
        await saveWorkspace(workspacePath, w);
        return json({ approved: db.instructions.filter((i) => i.status === "approved").length, preferences: db.preferences.length });
      }
    }
  };
