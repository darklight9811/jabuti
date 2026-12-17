import { useMutation, useQuery } from "@tanstack/react-query";
import { deleteRun, jobQuery, runsQuery, startTraining, stopTraining } from "./query";

export const useJob = () => useQuery(jobQuery());
export const useRuns = (polling: boolean) => useQuery(runsQuery(polling));
export const useStartTraining = () => useMutation(startTraining());
export const useStopTraining = () => useMutation(stopTraining());
export const useDeleteRun = () => useMutation(deleteRun());
