import { Any, act } from "@/shared/lib/query";
import { queryOptions } from "@tanstack/react-query";
import { api } from "@/shared/lib/api";
import { OpenRouterCfg, OpenRouterModels } from "../domain/schemas";

export const openrouterQuery = () => queryOptions({ queryKey: ["openrouter"], queryFn: () => api(OpenRouterCfg, "GET", "settings/openrouter") });
export const openrouterModelsQuery = () =>
  queryOptions({ queryKey: ["openrouter", "models"], queryFn: () => api(OpenRouterModels, "GET", "settings/openrouter/models"), staleTime: 10 * 60_000, retry: false });
export const saveOpenRouter = act(Any, "PUT", "settings/openrouter", [["openrouter"]]);
