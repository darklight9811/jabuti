import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import {
  createEntry,
  datasetsQuery,
  deleteEntry,
  describeSource,
  dismissJob,
  entriesQuery,
  entryTextQuery,
  hfCardQuery,
  hfInfoQuery,
  hfSampleQuery,
  hfJobsQuery,
  importGit,
  switchToStream,
  importOpenRouter,
  previewSynthetic,
  saveSynthetic,
  importScrape,
  importText,
  parallelReport,
  qualityReport,
  savedQualityQuery,
  REFRESH,
  retryJob,
  hfSearchQuery,
  startHfImport,
} from "./query";

export const useDatasets = () => useQuery(datasetsQuery());
export const useEntries = (source: string, page = 0, q = "") => useQuery(entriesQuery(source, page, q));
export const useEntryText = (source: string, name: string | null) => useQuery(entryTextQuery(source, name));
export const useCreateEntry = (source: string) => useMutation(createEntry(source)());
export const useDeleteEntry = (source: string) => useMutation(deleteEntry(source)());
/** Inspect a source with the tokenizer chosen in the form at the moment of the call. */
export const useDescribe = (source: string, tokenizer: string) => {
  const t = useRef(tokenizer);
  t.current = tokenizer;
  return useMutation(describeSource(source, () => t.current)());
};
export const useSavedQuality = (source: string) => useQuery(savedQualityQuery(source));
export const useQuality = (source: string) => useMutation(qualityReport(source)());
export const useParallelReport = (source: string) => useMutation(parallelReport(source)());
export const useImportScrape = () => useMutation(importScrape());
export const useImportText = () => useMutation(importText());
export const useImportGit = () => useMutation(importGit());
export const useImportOpenRouter = () => useMutation(importOpenRouter());
export const usePreviewSynthetic = () => useMutation(previewSynthetic());
export const useSaveSynthetic = () => useMutation(saveSynthetic());
export const useHfSearch = (term: string) => useQuery(hfSearchQuery(term));
export const useHfCard = (dataset: string) => useQuery(hfCardQuery(dataset));
export const useHfSample = (source: string, enabled: boolean) => useQuery(hfSampleQuery(source, enabled));
export const useHfInfo = (dataset: string) => useQuery(hfInfoQuery(dataset));
export const useSwitchToStream = () => useMutation(switchToStream());
export const useStartHfImport = () => useMutation(startHfImport());
export const useDismissJob = () => useMutation(dismissJob());
export const useRetryJob = () => useMutation(retryJob());
/** Imports since the server started; polls while any runs and refreshes the dataset lists when one finishes. */
export const useHfJobs = () => {
  const qc = useQueryClient(),
    jobs = useQuery(hfJobsQuery()),
    was = useRef<number | null>(null),
    ended = jobs.data?.filter((j) => j.state !== "running" && j.state !== "queued").length;
  // with a queue the running count can stay the same when one import ends and the next starts, so watch the finished count instead
  useEffect(() => {
    if (ended === undefined) return;
    if (was.current !== null && ended > was.current) REFRESH.forEach((queryKey) => void qc.invalidateQueries({ queryKey }));
    was.current = ended;
  }, [ended, qc]);
  return jobs;
};
