import { useMutation, useQuery, keepPreviousData } from "@tanstack/react-query";
import {
  backendsQuery,
  estimateQuery,
  type EstimateIn,
  deleteRun,
  jobQuery,
  joinedQuery,
  joinRun,
  leaveRun,
  runsQuery,
  startTraining,
  stopTraining,
  pausedQuery,
  pauseTraining,
  resumeTraining,
  discardPaused,
  lossQuery,
} from "./query";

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
export const usePaused = () => useQuery(pausedQuery());
export const useLossHistory = (name: string) => useQuery(lossQuery(name));
export const usePauseTraining = () => useMutation(pauseTraining());
export const useResumeTraining = () => useMutation(resumeTraining());
export const useDiscardPaused = () => useMutation(discardPaused());

/** The last answer stays while the next one is measured, so what shows it does not jump. */
export const useEstimate = (p: EstimateIn, enabled: boolean) => useQuery({ ...estimateQuery(p, enabled), placeholderData: keepPreviousData });
