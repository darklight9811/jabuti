import { useMutation, useQuery } from "@tanstack/react-query";
import { openrouterModelsQuery, openrouterQuery, saveOpenRouter } from "./query";

export const useOpenRouterConfig = () => useQuery(openrouterQuery());
export const useOpenRouterModels = () => useQuery(openrouterModelsQuery());
export const useSaveOpenRouter = () => useMutation(saveOpenRouter());
