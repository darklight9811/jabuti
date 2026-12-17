import { queryOptions } from "@tanstack/react-query";
import { api } from "@/shared/lib/api";
import { Any, act } from "@/shared/lib/query";
import { Ann, Deleted, Lang, Pair, Text } from "../domain/schemas";

const REFRESH = [["ann"], ["state"]];
export const annQuery = () => queryOptions({ queryKey: ["ann"], queryFn: () => api(Ann, "GET", "ann") });
export const deleteItem = act(Deleted, "DELETE", (b: { kind: string; id: string }) => `ann/item?kind=${b.kind}&id=${b.id}`, REFRESH);
export const exportAnnotations = act(Any, "POST", "ann/export", REFRESH);
export const checkLanguage = act(Lang, "GET", "ann/language");
export const languageEval = act(Any, "POST", "ann/language-eval");
export const addInstruction = act(Any, "POST", "ann/instruction", REFRESH);
export const askPair = act(Pair, "POST", "ann/pair");
export const savePreference = act(Any, "POST", "ann/pref", REFRESH);
export const askModel = act(Text, "POST", "generate");
export const saveRedTeam = act(Any, "POST", "ann/redteam", REFRESH);
export const review = act(Any, "POST", "ann/review", REFRESH);
