import { api } from "@/shared/lib/api";
import { Out } from "../domain/schemas";

export type GenerateBody = { model: string; prompt: string; n: number; temperature: number; topK: number; seed: number };
export const generateOnce = (body: GenerateBody) => api(Out, "POST", "generate", body);
