import { queryOptions } from "@tanstack/react-query";
import { type } from "arktype";
import { api } from "@/shared/lib/api";
import { Ok, act } from "@/shared/lib/query";
import { Job, Runs } from "../domain/schemas";

const REFRESH = [["job"], ["perf"], ["runs"]];
export const jobQuery = () => queryOptions({ queryKey: ["job"], queryFn: () => api(Job, "GET", "job"), refetchInterval: 1000 });
export const backendsQuery = () => queryOptions({ queryKey: ["backends"], queryFn: () => api(type("string[]"), "GET", "backends"), staleTime: Infinity });
export const runsQuery = (polling: boolean) => queryOptions({ queryKey: ["runs"], queryFn: () => api(Runs, "GET", "runs"), refetchOnMount: "always", refetchInterval: polling ? 3000 : false });
export const startTraining = act(Ok, "POST", "train", REFRESH);
export const stopTraining = act(Ok, "POST", "stop", REFRESH);
export const deleteRun = act(Ok, "DELETE", (b: { name: string; kind: string }) => `run?kind=${b.kind}&name=${encodeURIComponent(b.name)}`, [["runs"]]);
