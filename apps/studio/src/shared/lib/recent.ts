import { setFlag, useFlag } from "@/shared/lib/flag";

const KEY = "jabuti-recent";

/** The last few service pages opened, newest first. */
export const pushRecent = (path: string) => {
  const now = [path, ...readRecent().filter((p) => p !== path)].slice(0, 4);
  setFlag(KEY, JSON.stringify(now));
};
const parse = (raw: string | null): string[] => {
  try {
    const v = JSON.parse(raw ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
};
const readRecent = () => parse(localStorage.getItem(KEY));
export const useRecent = () => parse(useFlag(KEY));
