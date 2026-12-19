import { DEFAULT_OPTS, type Gen, type Opts } from "../domain/schemas";

const KEY = "jabuti-generate";
/** The last settings and the last runs, kept in this browser. */
export const loadGenerate = () => {
  try {
    return { opts: { ...DEFAULT_OPTS, ...JSON.parse(localStorage.getItem(KEY + "-opts") ?? "{}") } as Opts, history: JSON.parse(localStorage.getItem(KEY) ?? "[]") as Gen[] };
  } catch {
    return { opts: { ...DEFAULT_OPTS }, history: [] as Gen[] };
  }
};
export const saveOpts = (o: Opts) => localStorage.setItem(KEY + "-opts", JSON.stringify(o));
export const saveHistory = (h: Gen[]) => localStorage.setItem(KEY, JSON.stringify(h.slice(0, 30)));
