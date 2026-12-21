import { mb } from "@/shared/lib/format";
import { type HfJobList } from "../domain/schemas";

export type ImportJob = (typeof HfJobList.infer)[number];
const UNIT = { scrape: "page", openrouter: "document", model: "step" } as const;
/** One line on what a running or finished import is doing, by import method. */
export const jobDetail = (j: ImportJob) => {
  if (j.state === "queued") return "Queued";
  if (j.note && j.state === "running") return j.note;
  if (j.kind === "huggingface")
    return `${j.rows.toLocaleString()} rows · source file ${Math.min(j.filesTotal, j.filesDone + (j.state === "running" ? 1 : 0))} of ${j.filesTotal}${j.state === "running" ? "" : ` · ${j.shards} file(s) · ${gb(j.bytes)} written`}${j.column ? ` · column ${j.column}` : ""}`;
  if (j.kind === "model") return j.state === "done" ? `${j.rows.toLocaleString()} parameters` : `step ${Math.min(3, j.filesDone + 1)} of 3`;
  if (j.state === "running") return j.kind === "git" || j.kind === "text" ? "Working…" : `${UNIT[j.kind]} ${Math.min(j.filesTotal, j.filesDone + 1)} of ${j.filesTotal}`;
  return `${j.shards} file(s) · ${gb(j.bytes)}`;
};
/** Running imports that can be stopped: a model import or pasted text finishes too fast or too atomically. */
export const canRetry = (j: ImportJob) => j.state === "failed" || j.state === "cancelled";
export const canCancel = (j: ImportJob) => j.state === "queued" || (j.state === "running" && j.kind !== "model" && j.kind !== "text");

/** Bytes of one file or entry. */
export const entrySize = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
/** Bytes of a whole dataset. */
export const datasetSize = (n: number) => (n < 1024 ? `${n} B` : mb(n));
export const gb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} MB`);
/** A local dataset name proposed from a Hugging Face id. */
export const hfLocalName = (id: string) =>
  id
    .split("/")
    .pop()!
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "-")
    .slice(0, 60);

/** Whether a dataset may be exported: what is only read from Hugging Face is not sent back, a copy kept here may be (the server enforces it). */
export const exportable = (d?: { kind: string; origin?: string | null }) =>
  !!d && d.kind !== "huggingface" && (d.kind === "folder" || !/^(huggingface:|https?:\/\/([\w-]+\.)?(huggingface\.co|hf\.co)\/)/i.test(d.origin ?? ""));

/** The Hugging Face dataset id of an origin that reads `huggingface:<id> (...)`. */
export const hfId = (origin?: string | null) => origin?.match(/^huggingface:(\S+)/)?.[1];
/** The Hugging Face page of a dataset whose origin reads `huggingface:<id> (...)`. */
export const hfUrl = (origin?: string | null) => {
  const id = hfId(origin);
  return id ? `https://huggingface.co/datasets/${id}` : undefined;
};
