import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Snapshot } from "../../distributed/app/coordinator.ts";
import type { GPTConfig } from "../../model/index.ts";

export interface PausedRun {
  id: string;
  /** the POST /api/train body the run was started with */
  body: Record<string, unknown>;
  model: GPTConfig;
  step: number;
  steps: number;
  /** steps that fit in about an hour on this machine; 0 until measured */
  levelSteps: number;
  startedAt: number;
  savedAt: number;
}

/** One file per unfinished run: a JSON line with `PausedRun`, a JSON line with the history, then the raw floats (weights, Adam m, Adam v, outer momentum). */
export const savePaused = async (dir: string, run: PausedRun, s: Snapshot) => {
  mkdirSync(dir, { recursive: true });
  const parts = [s.weights, s.adam?.m, s.adam?.v, s.outer].map((p) => p ?? new Float32Array(0));
  const rest = { history: s.history, zs: s.zs, t: s.adam?.t ?? 0, sizes: parts.map((p) => p.length) };
  const file = join(dir, `${run.id}.train`);
  await Bun.write(`${file}.tmp`, new Blob([`${JSON.stringify(run)}\n${JSON.stringify(rest)}\n`, ...(parts as BlobPart[])]));
  renameSync(`${file}.tmp`, file); // a crash or a power cut mid-write leaves the previous save intact
};

const fileOf = (dir: string, id: string) => {
  const file = join(dir, `${id}.train`);
  if (!/^[\w.-]+$/.test(id) || !existsSync(file)) throw new Error("no such paused run");
  return file;
};

export const loadPaused = async (dir: string, id: string): Promise<{ run: PausedRun; snapshot: Snapshot }> => {
  const buf = new Uint8Array(await Bun.file(fileOf(dir, id)).arrayBuffer()),
    a = buf.indexOf(10),
    b = buf.indexOf(10, a + 1),
    text = new TextDecoder();
  const run = JSON.parse(text.decode(buf.subarray(0, a))) as PausedRun,
    rest = JSON.parse(text.decode(buf.subarray(a + 1, b))) as Pick<Snapshot, "history" | "zs"> & { t: number; sizes: number[] };
  let o = b + 1;
  const [weights, m, v, outer] = rest.sizes.map((n) => new Float32Array(buf.slice(o, (o += n * 4)).buffer)) as [Float32Array, Float32Array, Float32Array, Float32Array];
  if (o !== buf.length) throw new Error("the saved run is damaged");
  return { run, snapshot: { step: run.step, weights, history: rest.history, zs: rest.zs, ...(rest.t ? { adam: { t: rest.t, m, v } } : {}), ...(outer.length ? { outer } : {}) } };
};

/** Newest first. Only the first line of each file is read: the rest can be gigabytes. */
export const listPaused = async (dir: string) => {
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".train")) : [];
  const rows = await Promise.all(
    files.map(async (f) => {
      const path = join(dir, f),
        head = await Bun.file(path).slice(0, 65536).text();
      try {
        return { ...(JSON.parse(head.slice(0, head.indexOf("\n"))) as PausedRun), bytes: statSync(path).size };
      } catch {
        return null;
      }
    }),
  );
  return rows.filter((r) => r !== null).sort((x, y) => y.savedAt - x.savedAt);
};

export const removePaused = (dir: string, id: string) => rmSync(fileOf(dir, id));
