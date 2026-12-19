import type { Model } from "@/features/models/domain/schemas";

export const f3 = (v: number | null | undefined) => (v == null ? "–" : v.toFixed(3));
export const lower = (metric?: string) => metric === "ppl";
/** 0 (worst) to 1 (best) among the scores of one task; perplexity is better when lower. */
export const heat = (v: number, all: number[], low: boolean) => {
  const a = Math.min(...all),
    b = Math.max(...all);
  return a === b ? 1 : low ? (b - v) / (b - a) : (v - a) / (b - a);
};
/** The models an evaluation can run on: every kind, plus the latest run. `bases` are the ones a model can be compared to. */
export const evalChoices = (models: Pick<Model, "name" | "kind">[] | undefined) => ({
  bases: models?.filter((m) => m.kind === "base").map((m) => m.name) ?? [],
  models: [["latest", "latest run"], ...(models ?? []).map((m) => [`${m.kind}:${m.name}`, `${m.kind} ${m.name}`] as [string, string])],
});
