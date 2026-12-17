import { queryOptions } from "@tanstack/react-query";
import { api } from "@/shared/lib/api";
import { act } from "@/shared/lib/query";
import { Deleted, Micro, Perf } from "../domain/schemas";

export const perfQuery = () => queryOptions({ queryKey: ["perf"], queryFn: () => api(Perf, "GET", "perf"), refetchInterval: 2000 });
export const deletePerfRun = act(Deleted, "DELETE", (b: { at: number }) => `perf/run?at=${b.at}`, [["perf"]]);
export const kernelBenchmark = act(Micro, "POST", "perf/micro");
