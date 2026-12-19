import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { loadWorkspace, makeBatcher } from "../../datasets/index.ts";
import { filterPairs, loadPairs, pairTasks } from "../index.ts";
import { ensureTokenizers, get } from "../../tokenizers/index.ts";
import { json, type Ctx } from "../../../context.ts";

/** HTTP routes of the bilingual feature; `undefined` means "not mine". */
export const routes =
  (c: Ctx) =>
  async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
    const { workspacePath, evalsDir, seed } = c;
    switch (key) {
      case "GET /api/parallel": {
        // what the alignment filters keep and drop for a parallel source
        const cfg = (await loadWorkspace(workspacePath)).sources.find((s) => s.id === q.get("source"));
        if (cfg?.kind !== "parallel") throw new Error("pick a parallel source");
        const all = await loadPairs(cfg.path),
          { kept, dropped } = filterPairs(all, { license: cfg.license, origin: cfg.origin });
        const reasons: Record<string, number> = {};
        for (const d of dropped) reasons[d.reason.replace(/[\d.]+/g, "#")] = (reasons[d.reason.replace(/[\d.]+/g, "#")] ?? 0) + 1;
        return json({ total: all.length, kept: kept.length, reasons, dropped: dropped.slice(0, 30), sample: kept.slice(0, 5) });
      }
      case "POST /api/parallel/tasks": {
        // write translation + retrieval eval tasks from a parallel source's kept pairs
        const cfg = (await loadWorkspace(workspacePath)).sources.find((s) => s.id === body.source);
        if (cfg?.kind !== "parallel") throw new Error("pick a parallel source");
        const { kept } = filterPairs(await loadPairs(cfg.path), { license: cfg.license, origin: cfg.origin });
        if (kept.length < 3) throw new Error("need at least 3 good pairs");
        const t = pairTasks(kept, +body.n || 50);
        mkdirSync(evalsDir, { recursive: true });
        for (const [k, items] of Object.entries(t)) await Bun.write(join(evalsDir, `${body.source}-${k}.jsonl`), items.map((i) => JSON.stringify(i)).join("\n") + "\n");
        return json({ written: [`${body.source}-translation`, `${body.source}-retrieval`], items: t.translation.length });
      }
      case "GET /api/ratios": {
        // target vs realized language shares of a mixture, measured over real batches
        const w = await loadWorkspace(workspacePath),
          mix = w.mixtures.find((m) => m.id === q.get("mixture"));
        if (!mix) throw new Error("unknown mixture");
        await ensureTokenizers(w.tokenizers);
        const d = await makeBatcher(w.sources, mix, { ctx: 8, B: 4, seed: 7 });
        for (let i = 0; i < Math.min(2000, +(q.get("batches") ?? 300)); i++) d.next();
        return json({ targets: mix.targets ?? null, realized: d.realized() });
      }
    }
  };
