import { type } from "arktype";

/** OpenRouter settings as the server reports them. The key itself never comes back, only whether one is stored. */
export const OpenRouterCfg = type({ keySet: "boolean", keyHint: "string", model: "string" });
export const OpenRouterModels = type({ models: type({ id: "string", name: "string" }).array() });
