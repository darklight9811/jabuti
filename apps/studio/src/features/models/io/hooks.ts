import { useMutation, useQuery } from "@tanstack/react-query";
import { deleteModel, importAdapter, importBase, mergeAdapter, modelsQuery, quantize, renameModel } from "./query";

export const useRenameModel = () => useMutation(renameModel());

export const useModels = () => useQuery(modelsQuery());
export const useDeleteModel = () => useMutation(deleteModel());
export const useImportBase = () => useMutation(importBase());
export const useImportAdapter = () => useMutation(importAdapter());
export const useQuantize = () => useMutation(quantize());
export const useMergeAdapter = () => useMutation(mergeAdapter());
