import { Any } from "@/shared/lib/query";
import { api } from "@/shared/lib/api";

export const send = (method: string, path: string, body?: unknown) => api(Any, method, path, body ?? {});
