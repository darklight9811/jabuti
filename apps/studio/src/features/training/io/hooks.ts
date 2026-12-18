import { useMutation, useQuery } from "@tanstack/react-query";
import { backendsQuery, estimateQuery, type EstimateIn, deleteRun, jobQuery, joinedQuery, joinRun, leaveRun, runsQuery, startTraining, stopTraining } from "./query";

/** The matrix backends the server offers: cpu, blocked, and cuda when it has an NVIDIA GPU. */
export const useBackends = () => useQuery(backendsQuery());
export const useJob = () => useQuery(jobQuery());
export const useRuns = (polling: boolean) => useQuery(runsQuery(polling));
export const useJoined = () => useQuery(joinedQuery());
export const useJoinRun = () => useMutation(joinRun());
export const useLeaveRun = () => useMutation(leaveRun());
export const useStartTraining = () => useMutation(startTraining());
export const useStopTraining = () => useMutation(stopTraining());
export const useDeleteRun = () => useMutation(deleteRun());

export const useEstimate = (p: EstimateIn, enabled: boolean) => useQuery(estimateQuery(p, enabled));
