import { Ok, Any } from "@/shared/lib/query";
import { type Json } from "@/features/webmcp/domain/types";
import { q } from "@/features/webmcp/helpers/format";
import { api } from "@/shared/lib/api";

export const get = (path: string, args: Json = {}) => api(Any, "GET", `${path}${Object.keys(args).length ? `?${q(args)}` : ""}`);
export const send = (method: string, path: string, body?: unknown) => api(Any, method, path, body ?? {});
/** Edit the workspace (sources and mixtures) the same way the Datasets and Mixtures pages do. */
export const edit = async (fn: (w: { sources: Json[]; mixtures: Json[] }) => void) => {
  const { workspace } = (await get("state")) as { workspace: { sources: Json[]; mixtures: Json[] } };
  fn(workspace);
  await api(Ok, "PUT", "workspace", workspace);
  return { ok: true };
};
