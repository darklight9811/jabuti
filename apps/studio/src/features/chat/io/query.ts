import { api, apiStream } from "@/shared/lib/api";
import { Hits, Out, type Part } from "../domain/types";

/** With `onText`, the reply is shown while it is written. */
export const generate = (b: { model: string; parts: Part[]; n: number; temperature: number }, onText?: (text: string) => void) =>
  onText ? apiStream(Out, "generate", b, onText) : api(Out, "POST", "generate", b);
/** Passages of the user's own datasets that match a question. */
export const searchData = (b: { query: string; sources?: string[]; k: number }) => api(Hits, "POST", "rag/search", b);
