import { useModels } from "@/features/models/io/hooks";
import { evalChoices } from "../helpers/score";
import { useMutation, useQuery } from "@tanstack/react-query";
import { addTask, compareToBase, deleteResults, deleteTask, evalsQuery, rateOutput, releaseGate, runEvaluation, saveFinding, saveGate, tryPrompt } from "./query";

export const useEvals = () => useQuery(evalsQuery());
export const useDeleteResults = () => useMutation(deleteResults());
export const useDeleteTask = () => useMutation(deleteTask());
export const useRate = () => useMutation(rateOutput());
export const useAddTask = () => useMutation(addTask());
export const useRunEvaluation = () => useMutation(runEvaluation());
export const useCompareToBase = () => useMutation(compareToBase());
export const useReleaseGate = () => useMutation(releaseGate());
export const useSaveGate = () => useMutation(saveGate());
export const useTryPrompt = () => useMutation(tryPrompt());
export const useSaveFinding = () => useMutation(saveFinding());

/** The models a task can be run on (and the bases one can be compared to). */
export const useEvalModels = () => evalChoices(useModels().data);
