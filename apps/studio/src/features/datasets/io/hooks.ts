import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { createEntry, datasetsQuery, deleteEntry, describeSource, dismissJob, entriesQuery, entryTextQuery, hfInfoQuery, hfJobsQuery, importGit, importOpenRouter, importScrape, importText, parallelReport, REFRESH, searchHf, startHfImport } from "./query";

export const useDatasets = () => useQuery(datasetsQuery());
export const useEntries = (source: string) => useQuery(entriesQuery(source));
export const useEntryText = (source: string, name: string | null) => useQuery(entryTextQuery(source, name));
export const useCreateEntry = (source: string) => useMutation(createEntry(source)());
export const useDeleteEntry = (source: string) => useMutation(deleteEntry(source)());
/** Inspect a source with the tokenizer chosen in the form at the moment of the call. */
export const useDescribe = (source: string, tokenizer: string) => { const t = useRef(tokenizer); t.current = tokenizer; return useMutation(describeSource(source, () => t.current)()); };
export const useParallelReport = (source: string) => useMutation(parallelReport(source)());
export const useImportScrape = () => useMutation(importScrape());
export const useImportText = () => useMutation(importText());
export const useImportGit = () => useMutation(importGit());
export const useImportOpenRouter = () => useMutation(importOpenRouter());
export const useHfSearch = () => useMutation({ mutationFn: searchHf });
export const useHfInfo = (dataset: string) => useQuery(hfInfoQuery(dataset));
export const useStartHfImport = () => useMutation(startHfImport());
export const useDismissJob = () => useMutation(dismissJob());
/** Imports since the server started; polls while any runs and refreshes the dataset lists when one finishes. */
export const useHfJobs = () => {
  const qc = useQueryClient(), jobs = useQuery(hfJobsQuery()), was = useRef(0), running = jobs.data?.filter((j) => j.state === "running").length ?? 0;
  useEffect(() => { if (was.current > running) REFRESH.forEach((queryKey) => void qc.invalidateQueries({ queryKey })); was.current = running; }, [running, qc]);
  return jobs;
};
