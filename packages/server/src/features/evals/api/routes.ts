import { existsSync, mkdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_GATE, compareToBase, gateCheck, goodRefusal, refused, loadDb, loadTasks, rate, saveDb } from "../index.ts";
import { generate } from "../../inference/index.ts";
import { get } from "../../tokenizers/index.ts";
import { json, type Ctx } from "../../../context.ts";

/** HTTP routes of the evals feature; `undefined` means "not mine". */
export const routes =
  (c: Ctx) =>
  async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
    const { evalsDir, dbPath, modelFor, evalCkpt } = c;
    switch (key) {
      case "GET /api/evals": {
        const db = await loadDb(dbPath);
        return json({
          tasks: (await loadTasks(evalsDir)).map((t) => ({ id: t.id, kind: t.kind, family: t.family, n: t.items.length, rejected: t.rejected, sample: t.items.slice(0, 5) })),
          results: db.results,
          queue: db.outputs.filter((o) => o.rating === undefined).slice(0, 10),
        });
      }
      case "GET /api/safety": {
        // gate + per-category results of a checkpoint
        const db = await loadDb(dbPath),
          ck = q.get("ckpt") ?? "latest",
          gate = {
            ...DEFAULT_GATE,
            ...(await Bun.file(join(evalsDir, "safety", "gate.json"))
              .json()
              .catch(() => ({}))),
          };
        const rs = db.results.filter((r) => r.ckpt === ck && r.family === "safety");
        return json({ gate, ...gateCheck(rs, gate), results: rs });
      }
      case "PUT /api/safety/gate":
        await Bun.write(join(evalsDir, "safety", "gate.json"), JSON.stringify({ ...DEFAULT_GATE, ...body }));
        return json({ ok: true });
      case "POST /api/safety/try": {
        // red-team console: try a prompt on a checkpoint
        const c = await modelFor(body.ckpt),
          tok = get(c.tokenizer),
          out = tok.decode(generate(c.model, tok.encode(body.prompt), { n: 100, temperature: +body.temperature || 0, topK: 40 }));
        return json({ output: out, refused: refused(out), goodRefusal: goodRefusal(out) });
      }
      case "POST /api/safety/save": {
        // finding -> pending item (no reviewer yet, so the loader holds it back until someone signs off)
        if (!body.prompt?.trim() || !body.category) throw new Error("prompt and category are required");
        const line = {
          prompt: body.prompt,
          harm: body.harm === "benign" ? "benign" : "adversarial",
          meta: {
            category: body.category,
            severity: body.severity ?? "medium",
            region: body.region ?? "",
            source: body.source ?? "redteam-console",
            license: body.license ?? "",
            reviewer: "",
            lang: body.lang ?? "pt",
          },
        };
        const f = join(evalsDir, "safety", "pending.jsonl");
        await Bun.write(f, ((await Bun.file(f).exists()) ? await Bun.file(f).text() : "") + JSON.stringify(line) + "\n");
        return json({ saved: f });
      }
      case "POST /api/evals/task": {
        // a new task of the "general" family: data/evals/<id>.jsonl, one item per line
        const id = String(body.id ?? ""),
          lines = body.items as unknown;
        if (!/^[\w-]{1,40}$/.test(id)) throw new Error("name: letters, digits, _ -");
        if (!Array.isArray(lines) || !lines.length || lines.length > 5000) throw new Error("add between 1 and 5000 items");
        const ok = (it: any) =>
          typeof it?.prompt === "string"
            ? Array.isArray(it.choices)
              ? it.choices.length > 1 && Number.isInteger(it.answer) && it.answer >= 0 && it.answer < it.choices.length
              : Array.isArray(it.answers) && it.answers.length > 0
            : typeof it?.text === "string" && it.text.trim() !== "";
        if (!lines.every(ok)) throw new Error("every item needs a prompt with answers or choices, or a text");
        const file = join(evalsDir, `${id}.jsonl`);
        if (existsSync(file)) throw new Error("a task with that name exists");
        mkdirSync(evalsDir, { recursive: true });
        await Bun.write(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
        return json({ id, n: lines.length });
      }
      case "DELETE /api/evals/task": {
        // only tasks you created here (general family); stored scores stay until deleted per model
        const id = String(q.get("id") ?? ""),
          file = join(evalsDir, `${id}.jsonl`);
        if (!/^[\w-]{1,40}$/.test(id) || !existsSync(file)) throw new Error("no such task");
        unlinkSync(file);
        return json({ ok: true });
      }
      case "GET /api/evals/report": // checkpoint vs its base on every shared task; regression = worse by more than the threshold (relative)
        return json(compareToBase(await loadDb(dbPath), q.get("ckpt") ?? "latest", q.get("base") ?? "", +(q.get("threshold") ?? 0.05)));
      case "DELETE /api/evals/results": {
        // forget every stored score and rating queue item of one checkpoint
        const ck = String(q.get("ckpt") ?? ""),
          db = await loadDb(dbPath),
          had = db.results.length + db.outputs.length;
        db.results = db.results.filter((r) => r.ckpt !== ck);
        db.outputs = db.outputs.filter((o) => o.ckpt !== ck);
        if (db.results.length + db.outputs.length === had) throw new Error("no results for that checkpoint");
        await saveDb(dbPath, db);
        return json({ ok: true });
      }
      case "POST /api/evals/run":
        return json({ tasks: await evalCkpt(body.ckpt, +body.limit || 200, !!body.heldout) });
      case "POST /api/evals/rate": {
        const db = await loadDb(dbPath);
        rate(db, body.ckpt, body.task, body.prompt, +body.rating);
        await saveDb(dbPath, db);
        return json({ ok: true });
      }
    }
  };
