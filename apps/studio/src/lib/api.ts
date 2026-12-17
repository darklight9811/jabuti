import { type } from "arktype";

/** Call the model server (proxied at /api) and validate the answer. A server `{error}` becomes a thrown Error. */
export async function api<T extends type.Any>(schema: T, method: string, path: string, body?: unknown): Promise<T["infer"]> {
  const token = typeof sessionStorage === "undefined" ? undefined : sessionStorage.getItem("jabuti-token");
  const res = await fetch(`/api/${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: token ? { authorization: `Bearer ${token}` } : {} });
  const json = await res.json();
  if (json && typeof json === "object" && "error" in json) throw new Error(String(json.error));
  const out = schema(json);
  if (out instanceof type.errors) throw new Error(`unexpected response from /api/${path}: ${out.summary}`);
  return out;
}
