import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerState } from "@/features/workspace/io/hooks";
import { modelChoices } from "../helpers/text";
import { addInstruction, annQuery, askModel, askPair, checkLanguage, deleteItem, exportAnnotations, languageEval, review, saveRedTeam, savePreference } from "./query";

export const useAnnotations = () => useQuery(annQuery());
export const useDeleteItem = () => useMutation(deleteItem());
export const useExportAnnotations = () => useMutation(exportAnnotations());
export const useCheckLanguage = () => useMutation(checkLanguage());
export const useLanguageEval = () => useMutation(languageEval());
export const useAddInstruction = () => useMutation(addInstruction());
export const useAskPair = () => useMutation(askPair());
export const useSavePreference = () => useMutation(savePreference());
export const useAskModel = () => useMutation(askModel());
export const useSaveRedTeam = () => useMutation(saveRedTeam());
export const useReview = () => useMutation(review());
export const useModelChoices = () => modelChoices(useServerState().data);
