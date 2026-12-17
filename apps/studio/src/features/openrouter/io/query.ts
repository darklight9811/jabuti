import { Any, act } from "@/shared/lib/query";
import { queryOptions } from "@tanstack/react-query";
import { api } from "@/shared/lib/api";
import { OpenRouterCfg } from "../domain/schemas";

export const openrouterQuery = () => queryOptions({ queryKey: ["openrouter"], queryFn: () => api(OpenRouterCfg, "GET", "settings/openrouter") });
export const saveOpenRouter = act(Any, "PUT", "settings/openrouter", [["openrouter"]]);
