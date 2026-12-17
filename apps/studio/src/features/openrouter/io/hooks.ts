import { useMutation, useQuery } from "@tanstack/react-query";
import { openrouterQuery, saveOpenRouter } from "./query";

export const useOpenRouterConfig = () => useQuery(openrouterQuery());
export const useSaveOpenRouter = () => useMutation(saveOpenRouter());
