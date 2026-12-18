import { useMutation, useQuery } from "@tanstack/react-query";
import { approveRequest, govQuery, savePolicy, scanText } from "./query";

export const usePolicy = () => useQuery(govQuery());
export const useSavePolicy = () => useMutation(savePolicy());
export const useApproveRequest = () => useMutation(approveRequest());
export const useScanText = () => useMutation(scanText());
