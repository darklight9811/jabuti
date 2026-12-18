import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { quantizeCheckpoint } from "../index.ts";
import { get } from "../../tokenizers/index.ts";
import { json, type Ctx } from "../../../context.ts";

/** HTTP routes of the training feature; `undefined` means "not mine". */
export const routes = (c: Ctx) => async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
  const { st, baseDir, runsDir, adaptersDir, ckptFile, killWorkers, startJob } = c;
  switch (key) {
    case "GET /api/runs": { // finished training outputs: full checkpoints and LoRA adapters, newest first
        const rows = (dir: string, ext: string, kind: "run" | "adapter") => { try { return readdirSync(dir).filter((f) => f.endsWith(ext)).map((f) => { const s = statSync(join(dir, f)); return { name: f.slice(0, -ext.length), kind, bytes: s.size, at: s.mtimeMs }; }); } catch { return []; } };
        return json([...rows(runsDir, ".ckpt", "run"), ...rows(adaptersDir, ".adapter", "adapter")].sort((x, y) => y.at - x.at));
      }
    case "DELETE /api/run": { // forget a finished run (its checkpoint or adapter file is deleted)
        const name = String(q.get("name") ?? ""), kind = q.get("kind");
        if (!/^[\w.-]+$/.test(name) || (kind !== "run" && kind !== "adapter")) throw new Error("bad run name or kind");
        const file = kind === "run" ? join(runsDir, `${name}.ckpt`) : join(adaptersDir, `${name}.adapter`);
        if (!existsSync(file)) throw new Error("no such run");
        unlinkSync(file); return json({ ok: true });
      }
    case "POST /api/quantize": {
        if (!/^[\w.-]+$/.test(body.name)) throw new Error("name: letters, digits, . _ -");
        mkdirSync(baseDir, { recursive: true });
        const src = ckptFile(String(body.model)), dst = join(baseDir, `${body.name}.ckpt`);
        await quantizeCheckpoint(src, dst);
        return json({ from: Bun.file(src).size, to: Bun.file(dst).size });
      }
    case "POST /api/train": await startJob(body); return json({ ok: true });
    case "POST /api/stop": if (st.job && !st.job.c.done) c.notify("info", "Training stopped", "/training", `Stopped at step ${st.job.c.step} of ${st.job.c.job.steps}`); killWorkers(); st.job = null; return json({ ok: true });
    case "GET /api/job":
        return json(st.job && { step: st.job.c.step, steps: st.job.c.job.steps, done: st.job.c.done, workers: st.job.c.workers.size, strategy: st.job.strategy, history: st.job.c.history.map((h) => h.loss), tokenizer: st.job.tokenizer, privacy: st.job.c.job.privacy ? { ...st.job.c.job.privacy, epsilon: st.job.c.accountant.epsilon, rounds: st.job.c.accountant.rounds, delta: st.job.c.accountant.delta } : null, port: st.server!.port });
  }
};
