import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import { type } from "arktype";
import { api } from "@/shared/lib/api";
import { Ok, act } from "@/shared/lib/query";
import { Describe, DatasetRows, EntryCreated, EntryRows, EntryText, HfCard, HfInfo, HfJobList, HfSample, HfList, HfStarted, Parallel, Quality, SavedQuality, Started } from "../domain/schemas";

export const REFRESH = [["state"], ["state", "sources"], ["datasets"], ["models"]];
const enc = encodeURIComponent;

export const datasetsQuery = () => queryOptions({ queryKey: ["datasets"], queryFn: () => api(DatasetRows, "GET", "datasets"), refetchOnMount: "always" });
export const ENTRIES_PAGE = 50;
/** One page of a folder dataset, optionally filtered by name; the previous page stays on screen while the next one loads. */
export const entriesQuery = (source: string, page = 0, q = "") =>
  queryOptions({
    queryKey: ["entries", source, page, q],
    queryFn: () => api(EntryRows, "GET", `entries?source=${enc(source)}&offset=${page * ENTRIES_PAGE}&limit=${ENTRIES_PAGE}&q=${enc(q)}`),
    placeholderData: keepPreviousData,
  });
export const entryTextQuery = (source: string, name: string | null) =>
  queryOptions({ queryKey: ["entry", source, name], queryFn: () => api(EntryText, "GET", `entries/view?source=${enc(source)}&name=${enc(name!)}`), enabled: name !== null });
export const hfInfoQuery = (dataset: string) => queryOptions({ queryKey: ["hf-info", dataset], queryFn: () => api(HfInfo, "GET", `huggingface/info?dataset=${enc(dataset)}`), retry: false });
export const hfCardQuery = (dataset: string) =>
  queryOptions({ queryKey: ["hf-card", dataset], queryFn: () => api(HfCard, "GET", `huggingface/card?dataset=${enc(dataset)}`), retry: false, staleTime: 10 * 60_000 });
export const hfSampleQuery = (source: string, enabled: boolean) =>
  queryOptions({ queryKey: ["hf-sample", source], queryFn: () => api(HfSample, "GET", `huggingface/sample?source=${enc(source)}`), enabled, retry: false, staleTime: 10 * 60_000 });
export const hfJobsQuery = () =>
  queryOptions({
    queryKey: ["hf-jobs"],
    queryFn: () => api(HfJobList, "GET", "jobs"),
    refetchInterval: (q) => (q.state.data?.some((j) => j.state === "running" || j.state === "queued") ? 1500 : false),
  });

export const createEntry = (source: string) => act(EntryCreated, "POST", "entries", [["entries", source], ["datasets"]]);
export const deleteEntry = (source: string) => act(Ok, "DELETE", (b: { name: string }) => `entries?source=${enc(source)}&name=${enc(b.name)}`, [["entries", source], ["datasets"]]);
export const describeSource = (source: string, tokenizer: () => string) => act(Describe, "GET", () => `describe?source=${enc(source)}&tokenizer=${enc(tokenizer())}`);
export const qualityReport = (source: string) => act(Quality, "GET", () => `datasets/report?source=${enc(source)}`, [["datasets"], ["quality", source]]);
export const savedQualityQuery = (source: string) =>
  queryOptions({ queryKey: ["quality", source], queryFn: () => api(SavedQuality, "GET", `datasets/report/saved?source=${enc(source)}`), refetchOnMount: "always" });
export const parallelReport = (source: string) => act(Parallel, "GET", () => `parallel?source=${enc(source)}`);

export const importScrape = act(Started, "POST", "datasets/scrape", [["hf-jobs"]]);
export const importText = act(Started, "POST", "datasets/text", [["hf-jobs"]]);
export const importGit = act(Started, "POST", "datasets/git", [["hf-jobs"], ...REFRESH]);
export const previewSynthetic = act(type({ rows: "string[]" }), "POST", "datasets/synthetic/preview");
/** Adds a synthetic dataset; with `replace`, changes the code of one. */
export const saveSynthetic = act(type({ id: "string" }), "POST", "datasets/synthetic", [...REFRESH]);
export const importOpenRouter = act(Started, "POST", "datasets/openrouter", [["hf-jobs"]]);
/** With nothing to search for: what jabuti users train on most, else the Hub's most downloaded. */
export const hfSearchQuery = (term: string) =>
  queryOptions({
    queryKey: ["hf-search", term],
    queryFn: async () => {
      // an older model server has no popular list: fall back quietly
      const popular = term.trim() ? [] : await api(HfList, "GET", "huggingface/popular").catch(() => []);
      return popular.length ? popular : api(HfList, "GET", `huggingface/search?q=${enc(term)}`);
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
export const startHfImport = act(HfStarted, "POST", "datasets/huggingface", [["hf-jobs"], ...REFRESH]);
export const switchToStream = act(type({ id: "string" }), "POST", "datasets/stream", [["datasets"], ["state"], ["state", "sources"], ["entries"]]);
export const retryJob = act(type({ ok: "boolean" }), "POST", (b: { id: string }) => `jobs/retry?id=${b.id}`, [["hf-jobs"], ["notifications"]]);
export const dismissJob = act(type({ ok: "boolean" }), "DELETE", (b: { id: string }) => `jobs?id=${b.id}`, [["hf-jobs"], ["datasets"], ["state"]]);
