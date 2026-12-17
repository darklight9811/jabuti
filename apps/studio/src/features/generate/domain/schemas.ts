import { type } from "arktype";

export const Out = type({ text: "string", promptTokens: "number", ctx: "number", ms: "number" });
export type Opts = { prompt: string; template: "raw" | "instruction"; n: number; temperature: number; topK: number; seed: string };
export type Res = { model: string; text: string; promptTokens: number; ctx: number; ms: number; n: number };
export type Gen = { id: number; at: number; prompt: string; opts: Opts; results: Res[] };
export const DEFAULT_OPTS: Opts = { prompt: "", template: "raw", n: 80, temperature: 0.8, topK: 40, seed: "" };
export const GROUP_LABEL = { run: "Trained runs", base: "Base models", adapter: "Adapters" } as const;
