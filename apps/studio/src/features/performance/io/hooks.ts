import { useMutation, useQuery } from "@tanstack/react-query";
import { deletePerfRun, kernelBenchmark, perfQuery } from "./query";

export const usePerf = () => useQuery(perfQuery());
export const useDeletePerfRun = () => useMutation(deletePerfRun());
export const useKernelBenchmark = () => useMutation(kernelBenchmark());
