import { queryOptions } from "@tanstack/react-query";
import { type } from "arktype";
import { api, fetchText } from "@/shared/lib/api";
import { parseLossCsv } from "../helpers/loss-stats";
import { Ok, act } from "@/shared/lib/query";
import { Job, Joined, Paused, Runs } from "../domain/schemas";

const REFRESH = [["job"], ["perf"], ["runs"], ["paused"], ["state"]];
export const jobQuery = () => queryOptions({ queryKey: ["job"], queryFn: () => api(Job, "GET", "job"), refetchInterval: 1000 });
export const backendsQuery = () => queryOptions({ queryKey: ["backends"], queryFn: () => api(type("string[]"), "GET", "backends"), staleTime: Infinity });
export const runsQuery = (polling: boolean) => queryOptions({ queryKey: ["runs"], queryFn: () => api(Runs, "GET", "runs"), refetchOnMount: "always", refetchInterval: polling ? 3000 : false });
export const startTraining = act(Ok, "POST", "train", REFRESH);
export const stopTraining = act(Ok, "POST", "stop", REFRESH);
/** Polled: a run can pause itself at the end of a level. */
export const pausedQuery = () => queryOptions({ queryKey: ["paused"], queryFn: () => api(Paused, "GET", "paused"), refetchOnMount: "always", refetchInterval: 5000 });
export const pauseTraining = act(Ok, "POST", "pause", REFRESH);
export const resumeTraining = act(Ok, "POST", "resume", REFRESH);
export const discardPaused = act(Ok, "DELETE", (b: { id: string }) => `paused?id=${encodeURIComponent(b.id)}`, [["paused"]]);
export const lossQuery = (name: string) => queryOptions({ queryKey: ["loss", name], queryFn: async () => parseLossCsv(await fetchText(`run/loss?name=${encodeURIComponent(name)}`)), retry: false });
export const joinedQuery = () => queryOptions({ queryKey: ["join"], queryFn: () => api(Joined, "GET", "join"), refetchInterval: 1000 });
export const joinRun = act(Ok, "POST", "join", [["join"]]);
export const leaveRun = act(Ok, "POST", "leave", [["join"]]);
export const deleteRun = act(Ok, "DELETE", (b: { name: string; kind: string }) => `run?kind=${b.kind}&name=${encodeURIComponent(b.name)}`, [["runs"]]);

const Estimate = type({ gflops: "number", stepSeconds: "number", totalSeconds: "number" });
export type EstimateIn = { backend: string; steps: number; batch: number; ctx: number; dim: number; layers: number; lowMem: boolean; checkpointing: boolean };
/** Seconds for the whole run, from a probe the server times on the chosen backend (the first request per backend takes a moment). */
export const estimateQuery = (p: EstimateIn, enabled: boolean) =>
  queryOptions({ queryKey: ["estimate", p], queryFn: () => api(Estimate, "POST", "perf/estimate", p), enabled, staleTime: Infinity, retry: false });
