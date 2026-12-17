import { useMutation, useQuery } from "@tanstack/react-query";
import { compareTokenizers, measureEfficiency, removeTokenizer, tokenize, tokenizersQuery, trainTokenizer } from "./query";

export const useTokenizers = () => useQuery(tokenizersQuery());
export const useRemoveTokenizer = () => useMutation(removeTokenizer());
export const useTrainTokenizer = () => useMutation(trainTokenizer());
export const useTokenize = (tokenizer: string | undefined, text: string) => useMutation({ mutationFn: () => tokenize(tokenizer!, text) });
export const useCompareTokenizers = () => useMutation(compareTokenizers());
export const useEfficiency = () => useMutation(measureEfficiency());
