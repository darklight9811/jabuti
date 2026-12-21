import { toast } from "@/shared/components/dialogs";
import { type } from "arktype";
import { authHeaders, getServerUrl } from "./server-url";

/** Call the model server (URL from onboarding) and validate the answer. A server `{error}` becomes a thrown Error. */
export async function api<T extends type.Any>(schema: T, method: string, path: string, body?: unknown): Promise<T["infer"]> {
  const res = await fetch(`${getServerUrl()}/api/${path}`, {
    method,
    headers: { ...authHeaders(), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401 && !path.startsWith("auth/")) window.dispatchEvent(new Event("jabuti-signed-out")); // the session ended: show the sign-in form
  const json = await res.json();
  if (json && typeof json === "object" && "error" in json) throw new Error(String(json.error));
  const out = schema(json);
  if (out instanceof type.errors) throw new Error(`unexpected response from /api/${path}: ${out.summary}`);
  return out;
}

/** Like `api`, for a route that answers one JSON object per line while it works: `onText` gets the text so far, the last object is the result. */
export async function apiStream<T extends type.Any>(schema: T, path: string, body: object, onText: (text: string) => void): Promise<T["infer"]> {
  const res = await fetch(`${getServerUrl()}/api/${path}`, { method: "POST", headers: { ...authHeaders(), "content-type": "application/json" }, body: JSON.stringify({ ...body, stream: true }) });
  if (res.status === 401) window.dispatchEvent(new Event("jabuti-signed-out"));
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "",
    last: { text?: string; error?: string } = {};
  const read = (line: string) => {
    if (!line.trim()) return;
    last = JSON.parse(line);
    if (last.error !== undefined) throw new Error(String(last.error));
    if (last.text !== undefined) onText(last.text);
  };
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    const lines = (buf + r.value).split("\n");
    buf = lines.pop()!;
    lines.forEach(read);
  }
  read(buf); // an error, or a server that does not stream, answers with one object and no newline
  const out = schema(last);
  if (out instanceof type.errors) throw new Error(`unexpected response from /api/${path}: ${out.summary}`);
  return out;
}

/** A text file from the model server. */
export async function fetchText(path: string) {
  const res = await fetch(`${getServerUrl()}/api/${path}`, { headers: authHeaders() });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `request failed: ${res.status}`);
  return res.text();
}

/** Save a file from the model server. A plain link cannot send the session token. */
export async function download(path: string, filename: string) {
  const res = await fetch(`${getServerUrl()}/api/${path}`, { headers: authHeaders() });
  if (!res.ok) return toast(`Download failed: ${((await res.json().catch(() => ({}))) as { error?: string }).error ?? res.status}`);
  const url = URL.createObjectURL(await res.blob());
  Object.assign(document.createElement("a"), { href: url, download: res.headers.get("content-disposition")?.match(/filename="?([^";]+)/)?.[1] ?? filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
