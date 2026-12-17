import { useMutation, useQuery } from "@tanstack/react-query";
import { chunksQuery, fetchRef, publish, savePeers } from "./query";

export const useChunks = () => useQuery(chunksQuery());
export const useSavePeers = () => useMutation(savePeers());
export const usePublish = () => useMutation(publish());
export const useFetchRef = () => useMutation(fetchRef());
