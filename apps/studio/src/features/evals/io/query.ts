import { queryOptions } from "@tanstack/react-query";
import { api } from "@/shared/lib/api";
import { Any, Ok, act } from "@/shared/lib/query";
import { Evals, Ran, Report, Safety, Try } from "../domain/schemas";

const REFRESH = [["evals"]];
const enc = encodeURIComponent;
export const evalsQuery = () => queryOptions({ queryKey: ["evals"], queryFn: () => api(Evals, "GET", "evals"), refetchInterval: 5000 });
export const deleteResults = act(Ok, "DELETE", (b: { ckpt: string }) => `evals/results?ckpt=${enc(b.ckpt)}`, REFRESH);
export const deleteTask = act(Ok, "DELETE", (b: { id: string }) => `evals/task?id=${enc(b.id)}`, REFRESH);
export const rateOutput = act(Any, "POST", "evals/rate", REFRESH);
export const addTask = act(Any, "POST", "evals/task", REFRESH);
export const runEvaluation = act(Ran, "POST", "evals/run", REFRESH);
export const compareToBase = act(Report, "GET", (b: { ckpt: string; base: string; threshold: number }) => `evals/report?ckpt=${enc(b.ckpt)}&base=${enc(b.base)}&threshold=${b.threshold}`);
export const releaseGate = act(Safety, "GET", (b: { ckpt: string }) => `safety?ckpt=${enc(b.ckpt)}`);
export const saveGate = act(Any, "PUT", "safety/gate");
export const tryPrompt = act(Try, "POST", "safety/try");
export const saveFinding = act(Any, "POST", "safety/save");
