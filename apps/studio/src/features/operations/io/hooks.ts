import { useQuery } from "@tanstack/react-query";
import { useHfJobs } from "@/features/datasets/io/hooks";
import { jobDetail } from "@/features/datasets/helpers/format";
import { chunksQuery } from "@/features/sharing/io/query";
import { jobQuery } from "@/features/training/io/query";

export type Op = { id: string; kind: string; name: string; detail: string; pct: number; to: string };

/** Everything running right now, gathered from the feature that owns it. Nothing is stored: each source is polled by its own query. */
export function useOperations() {
  const job = useQuery(jobQuery()),
    hf = useHfJobs(),
    chunks = useQuery(chunksQuery());
  const ops: Op[] = [
    ...(job.data && !job.data.done
      ? [
          {
            id: "train",
            kind: "Training",
            name: `${job.data.strategy} run on ${job.data.tokenizer}`,
            detail: `step ${job.data.step} of ${job.data.steps} · ${job.data.workers} worker(s)`,
            pct: job.data.step / Math.max(1, job.data.steps),
            to: "/training",
          },
        ]
      : []),
    ...(hf.data ?? [])
      .filter((j) => j.state === "running" || j.state === "queued")
      .map((j) => ({
        id: `hf-${j.id}`,
        kind: j.kind === "model" ? "Model import" : "Dataset import",
        name: `${j.name} from ${j.dataset}`,
        detail: jobDetail(j),
        pct: j.state === "queued" ? 0 : j.filesDone / Math.max(1, j.filesTotal),
        to: j.kind === "model" ? "/models" : "/datasets",
      })),
    ...(chunks.data?.downloads ?? [])
      .filter((d) => d.status === "running")
      .map((d) => ({ id: `dl-${d.ref}`, kind: "Download", name: d.ref.slice(0, 16) + "…", detail: `${d.done} of ${d.total || "?"} chunks`, pct: d.done / Math.max(1, d.total), to: "/training" })),
  ];
  return { ops, loading: job.isPending || hf.isPending || chunks.isPending };
}
