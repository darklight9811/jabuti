import { type } from "arktype";
import { api } from "./api";

/** OpenRouter settings as the server reports them. The key itself never comes back, only whether one is stored. */
export const OpenRouterCfg = type({ keySet: "boolean", keyHint: "string", model: "string" });
export const openrouterQuery = () => ({ queryKey: ["openrouter"], queryFn: () => api(OpenRouterCfg, "GET", "settings/openrouter") });
