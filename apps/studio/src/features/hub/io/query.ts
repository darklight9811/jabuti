import { type } from "arktype";
import { queryOptions } from "@tanstack/react-query";
import { api } from "@/shared/lib/api";
import { Any, act } from "@/shared/lib/query";

export type HubTarget = { kind: "dataset" | "run" | "base" | "adapter" | "tokenizer"; name: string };
const Token = type({ keySet: "boolean", keyHint: "string" });
const Exported = type({ repo: "string", url: "string" });

export const hubTokenQuery = (enabled: boolean) => queryOptions({ queryKey: ["hf-token"], queryFn: () => api(Token, "GET", "settings/huggingface"), enabled });
export const saveHubToken = act(Any, "PUT", "settings/huggingface", [["hf-token"]]);
export const exportToHub = act(Exported, "POST", "huggingface/export");
