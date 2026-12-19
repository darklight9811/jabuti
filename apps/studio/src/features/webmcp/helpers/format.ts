import type { Json } from "../domain/types";

export const LIMIT = 20000;
export const out = (v: unknown) => {
  const t = typeof v === "string" ? v : JSON.stringify(v, null, 1);
  return t.length > LIMIT ? `${t.slice(0, LIMIT)}\n… cut (${t.length} characters)` : t;
};
export const q = (o: Json) =>
  new URLSearchParams(
    Object.entries(o)
      .filter(([, v]) => v != null && v !== "")
      .map(([k, v]) => [k, String(v)]),
  ).toString();
