import { queryOptions } from "@tanstack/react-query";
import { api } from "@/shared/lib/api";
import { act } from "@/shared/lib/query";
import { Compared, Efficiency, Removed, Tokenized, Tokenizers, Trained } from "../domain/schemas";

export const tokenizersQuery = () => queryOptions({ queryKey: ["tokenizers"], queryFn: () => api(Tokenizers, "GET", "tokenizers"), refetchOnMount: "always" });
export const removeTokenizer = act(Removed, "DELETE", (b: { id: string }) => `tokenizer?id=${encodeURIComponent(b.id)}`, [["tokenizers"], ["state"]]);
export const trainTokenizer = act(Trained, "POST", "tokenizer/train", [["tokenizers"], ["state"], ["state", "sources"]]);
export const tokenize = (tokenizer: string, text: string) => api(Tokenized, "POST", "tokenize", { tokenizer, text });
export const compareTokenizers = act(Compared, "POST", "tokenizer/compare");
export const measureEfficiency = act(Efficiency, "POST", "tokenizer/efficiency");
