import { type } from "arktype";
import { authHeaders, getServerUrl } from "./server-url";

/** Call the model server (URL from onboarding) and validate the answer. A server `{error}` becomes a thrown Error. */
export async function api<T extends type.Any>(schema: T, method: string, path: string, body?: unknown): Promise<T["infer"]> {
  const res = await fetch(`${getServerUrl()}/api/${path}`, { method, headers: { ...authHeaders(), ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (res.status === 401 && !path.startsWith("auth/")) window.dispatchEvent(new Event("jabuti-signed-out")); // the session ended: show the sign-in form
  const json = await res.json();
  if (json && typeof json === "object" && "error" in json) throw new Error(String(json.error));
  const out = schema(json);
  if (out instanceof type.errors) throw new Error(`unexpected response from /api/${path}: ${out.summary}`);
  return out;
}

/** Save a file from the model server. A plain link cannot send the session token. */
export async function download(path: string, filename: string) {
  const res = await fetch(`${getServerUrl()}/api/${path}`, { headers: authHeaders() });
  if (!res.ok) return alert(`Download failed: ${((await res.json().catch(() => ({}))) as { error?: string }).error ?? res.status}`);
  const url = URL.createObjectURL(await res.blob());
  Object.assign(document.createElement("a"), { href: url, download: res.headers.get("content-disposition")?.match(/filename="?([^";]+)/)?.[1] ?? filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
