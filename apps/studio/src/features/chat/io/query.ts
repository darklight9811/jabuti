import { api } from "@/shared/lib/api";
import { Hits, Out, type Part } from "../domain/types";

export const generate = (b: { model: string; parts: Part[]; n: number; temperature: number }) => api(Out, "POST", "generate", b);
/** Passages of the user's own datasets that match a question. */
export const searchData = (b: { query: string; sources?: string[]; k: number }) => api(Hits, "POST", "rag/search", b);
