import { joinHeaders } from "../../auth/index.ts";
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { memoryMode } from "../app/step.ts";
import { nvmlGpu } from "../../tensor/app/nvml.ts";
import { quantizeCheckpoint } from "../index.ts";
import { listPaused, removePaused } from "../io/paused.ts";
import { get } from "../../tokenizers/index.ts";
import { json, type Ctx } from "../../../context.ts";

/** The chart needs a few hundred points, not one per step: this is polled every second and a long run has 100k+ steps. Keeps every n-th loss and always the latest. */
export const thin = (v: number[], max = 400) => {
  if (v.length <= max) return v;
  const k = Math.ceil(v.length / max),
    out = v.filter((_, i) => i % k === 0);
  if ((v.length - 1) % k) out.push(v.at(-1)!);
  return out;
};

/** The held-out losses on the points of `thin(losses)`: null where nothing was measured. */
export const thinVal = (h: { val?: number }[], max = 400) => {
  const k = Math.max(1, Math.ceil(h.length / max)),
    out = Array<number | null>(
      thin(
        h.map(() => 0),
        max,
      ).length,
    ).fill(null);
  h.forEach((x, i) => {
    if (x.val !== undefined) out[Math.min(out.length - 1, Math.floor(i / k))] = x.val;
  });
  return out;
};

/** Numbers about the run so far, from the full history (the chart only gets a thinned copy). */
export const runStats = (h: { step: number; loss: number; at: number; val?: number }[], startedAt: number, steps: number, done: boolean, now = Date.now()) => {
  if (!h.length) return { elapsedMs: now - startedAt, first: null, last: null, min: null, minStep: null, avg: null, recent: null, stepsPerSec: null, etaMs: null };
  const losses = h.map((x) => x.loss),
    mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  let m = 0;
  for (let i = 1; i < losses.length; i++) if (losses[i]! < losses[m]!) m = i;
  const measured = h.filter((x) => x.val !== undefined),
    best = measured.length ? measured.reduce((a, b) => (b.val! < a.val! ? b : a)) : null;
  const end = done ? h.at(-1)!.at : now,
    elapsedMs = end - startedAt,
    stepsPerSec = h.length / Math.max(1e-3, elapsedMs / 1000);
  return {
    ...(best ? { val: measured.at(-1)!.val!, bestVal: best.val!, bestValStep: best.step } : {}),
    elapsedMs,
    first: losses[0]!,
    last: losses.at(-1)!,
    min: losses[m]!,
    minStep: h[m]!.step,
    avg: mean(losses),
    recent: mean(losses.slice(-50)),
    stepsPerSec,
    etaMs: done ? 0 : (Math.max(0, steps - h.at(-1)!.step) / stepsPerSec) * 1000,
  };
};

/** What safe mode settled on, from the workers' reports (the leanest one wins). */
const safeSettings = (w: Record<string, number>[]) => {
  const s = w.filter((x) => "mem.micro" in x);
  if (!s.length) return undefined;
  const micro = s.map((x) => x["mem.micro"]!).filter((x) => x > 0);
  return (
    memoryMode({ microBatch: micro.length ? Math.min(...micro) : 0, checkpoint: s.some((x) => x["mem.blocks"]), headCheckpoint: s.some((x) => x["mem.heads"]) } as Parameters<typeof memoryMode>[0]) ||
    "everything fits"
  );
};

/** What the run is doing right now, for the page: before the first step there is no loss to show, and a silent card looks dead. */
export const runPhase = (j: { done: boolean; step: number; joined: number; spawned: number; alive: number; memory?: string }) => {
  if (j.done) return { stalled: false, phase: "Finished" };
  if (j.spawned && !j.alive) return { stalled: true, phase: "The training workers stopped, so nothing is computing. The notifications page says why; stop the run and start it again." };
  if (!j.joined) return { stalled: false, phase: j.spawned ? "Workers are starting" : "Waiting for a worker to join" };
  if (!j.step) return { stalled: false, phase: "Loading data and computing the first step. A large model can take minutes per step." };
  return { stalled: false, phase: j.memory ? `Training · memory safe mode: ${j.memory}` : "Training" };
};

/** HTTP routes of the training feature; `undefined` means "not mine". */
export const routes =
  (c: Ctx) =>
  async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
    const { st, baseDir, runsDir, adaptersDir, ckptFile, killWorkers, startJob, resumeJob, pausedDir, joinJob, leaveJob } = c;
    switch (key) {
      case "GET /api/runs": {
        // finished training outputs: full checkpoints and LoRA adapters, newest first
        const rows = (dir: string, ext: string, kind: "run" | "adapter") => {
          try {
            return readdirSync(dir)
              .filter((f) => f.endsWith(ext))
              .map((f) => {
                const s = statSync(join(dir, f));
                return { name: f.slice(0, -ext.length), kind, bytes: s.size, at: s.mtimeMs };
              });
          } catch {
            return [];
          }
        };
        return json([...rows(runsDir, ".ckpt", "run"), ...rows(adaptersDir, ".adapter", "adapter")].sort((x, y) => y.at - x.at));
      }
      case "GET /api/run/loss": {
        // step,loss of a finished run as a CSV file
        const name = String(q.get("name") ?? ""),
          file = join(runsDir, `${name.replace(/-best$/, "")}.csv`); // the best weights of a run share its curve
        if (!/^[\w.-]+$/.test(name) || !existsSync(file)) throw new Error("no loss file for this run");
        return new Response(Bun.file(file), { headers: { "content-type": "text/csv", "content-disposition": `attachment; filename="${name}-loss.csv"` } });
      }
      case "DELETE /api/run": {
        // forget a finished run (its checkpoint or adapter file is deleted)
        const name = String(q.get("name") ?? ""),
          kind = q.get("kind");
        if (!/^[\w.-]+$/.test(name) || (kind !== "run" && kind !== "adapter")) throw new Error("bad run name or kind");
        const file = kind === "run" ? join(runsDir, `${name}.ckpt`) : join(adaptersDir, `${name}.adapter`);
        if (!existsSync(file)) throw new Error("no such run");
        unlinkSync(file);
        try {
          unlinkSync(join(runsDir, `${name}.csv`));
        } catch {}
        return json({ ok: true });
      }
      case "POST /api/quantize": {
        if (!/^[\w.-]+$/.test(body.name)) throw new Error("name: letters, digits, . _ -");
        mkdirSync(baseDir, { recursive: true });
        const src = ckptFile(String(body.model)),
          dst = join(baseDir, `${body.name}.ckpt`);
        await quantizeCheckpoint(src, dst);
        return json({ from: Bun.file(src).size, to: Bun.file(dst).size });
      }
      case "POST /api/train":
        await startJob(body);
        return json({ ok: true });
      case "GET /api/paused":
        // unfinished runs saved to disk, except the one running now
        return json((await listPaused(pausedDir)).filter((r) => !st.job || st.job.c.done || r.id !== st.job.id).map(({ body, model: _, ...r }) => ({ ...r, name: String(body.mixture) })));
      case "POST /api/pause":
        if (!st.job || st.job.c.done) throw new Error("no run to pause");
        if (body.atLevelEnd !== undefined) st.job.pauseAtLevelEnd = !!body.atLevelEnd;
        else await st.job.pause();
        return json({ ok: true });
      case "POST /api/resume":
        await resumeJob(String(body.id));
        return json({ ok: true });
      case "DELETE /api/paused":
        if (st.job && !st.job.c.done && st.job.id === q.get("id")) throw new Error("this run is in progress: stop it instead");
        removePaused(pausedDir, String(q.get("id")));
        return json({ ok: true });
      case "POST /api/join":
        await joinJob(body);
        return json({ ok: true });
      case "POST /api/leave":
        leaveJob();
        return json({ ok: true });
      case "GET /api/join": {
        // the run this machine is helping with, as its host reports it
        const j = st.joined;
        return json(
          j && {
            url: j.url,
            workers: j.procs.length,
            alive: j.procs.filter((p) => p.exitCode === null && p.signalCode === null).length,
            job: await fetch(`${j.url}/api/job`, { headers: joinHeaders(j.key), signal: AbortSignal.timeout(5000) })
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null),
          },
        );
      }
      case "POST /api/stop":
        if (st.job && !st.job.c.done) c.notify("info", "Training stopped", "/training", `Stopped at step ${st.job.c.step} of ${st.job.c.job.steps}`);
        killWorkers();
        await st.job?.discard();
        st.job = null;
        return json({ ok: true });
      case "GET /api/job":
        return json(
          st.job && {
            step: st.job.c.step,
            steps: st.job.c.job.steps,
            done: st.job.c.done,
            workers: st.job.c.workers.size,
            strategy: st.job.strategy,
            history: thin(st.job.c.history.map((h) => h.loss)),
            val: thinVal(st.job.c.history),
            at: thin(st.job.c.history.map((h) => h.step)), // the step of each point above: a long run is thinned
            stats: runStats(st.job.c.history, st.job.c.startedAt, st.job.c.job.steps, st.job.c.done),
            ...runPhase({
              done: st.job.c.done,
              step: st.job.c.step,
              joined: st.job.c.workers.size,
              spawned: st.job.procs.length,
              alive: st.job.procs.filter((p) => p.exitCode === null && p.signalCode === null).length,
              memory: safeSettings([...st.job.c.workerStats.values()]),
            }),
            sinceStepMs: Date.now() - (st.job.c.history.at(-1)?.at ?? st.job.c.startedAt),
            tokenizer: st.job.tokenizer,
            level: st.job.level(),
            gpu: nvmlGpu(), // this machine's first GPU, not the other workers'
            pauseAtLevelEnd: st.job.pauseAtLevelEnd,
            privacy: st.job.c.job.privacy ? { ...st.job.c.job.privacy, epsilon: st.job.c.accountant.epsilon, rounds: st.job.c.accountant.rounds, delta: st.job.c.accountant.delta } : null,
            port: st.server!.port,
          },
        );
    }
  };
