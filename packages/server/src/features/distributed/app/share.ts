import { refDir } from "../../chunks/index.ts";
import type { JobConfig } from "../domain/protocol.ts";

/** Rewrite a job for a machine that has none of the host's files: everything is fetched by hash from `from`.
 *  The job comes from another machine, so a path it names is never read from this disk: what was not shared is refused. */
export const localize = async (job: JobConfig, from: string): Promise<JobConfig> => {
  const share = job.share ?? { sources: {}, tokenizers: {} };
  const need = (ref: string | undefined, what: string) => {
    const hash = ref?.replace(/^ref:/, "");
    if (!hash || !/^[0-9a-f]{64}$/.test(hash)) throw new Error(`cannot join: the run does not share ${what}`);
    return hash;
  };
  const entries = job.mixture.entries.filter((e) => e.weight > 0 || (e.weightEnd ?? 0) > 0);
  const sources = await Promise.all(
    [...new Set(entries.map((e) => e.source))].map(async (id) => {
      const c = job.sources.find((x) => x.id === id);
      if (!c) throw new Error(`cannot join: unknown source ${id}`);
      if (c.kind === "inline" || c.kind === "huggingface" || c.kind === "git" || c.kind === "synthetic") return c; // every machine fetches a streamed or git dataset itself, and runs synthetic code (sandboxed)
      if (c.kind === "ref") return { ...c, ref: need(c.ref, `source ${id}`), peers: [from, ...c.peers] };
      return { ...c, path: await refDir(need(share.sources[id], `source ${id}`), [from]) };
    }),
  );
  const used = new Set(entries.map((e) => e.tokenizer));
  const tokenizers = await Promise.all((job.tokenizers ?? []).filter((t) => used.has(t.id)).map(async (t) => ({ ...t, dir: await refDir(need(share.tokenizers[t.id], `tokenizer ${t.id}`), [from]) })));
  return {
    ...job,
    sources,
    tokenizers,
    mixture: { ...job.mixture, entries },
    peers: [from],
    ...(job.base ? { base: `ref:${need(job.base.startsWith("ref:") ? job.base : share.base, "the base model")}` } : {}),
    ...(job.distill ? { distill: { ...job.distill, teacher: `ref:${need(job.distill.teacher.startsWith("ref:") ? job.distill.teacher : share.teacher, "the teacher model")}` } } : {}),
  };
};
