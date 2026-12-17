import { type } from "arktype";
import { getServerUrl } from "./server-url";

/** Call the model server (URL from onboarding) and validate the answer. A server `{error}` becomes a thrown Error. */
export async function api<T extends type.Any>(schema: T, method: string, path: string, body?: unknown): Promise<T["infer"]> {
  const res = await fetch(`${getServerUrl()}/api/${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await res.json();
  if (json && typeof json === "object" && "error" in json) throw new Error(String(json.error));
  const out = schema(json);
  if (out instanceof type.errors) throw new Error(`unexpected response from /api/${path}: ${out.summary}`);
  return out;
}
