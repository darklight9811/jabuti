/** What the JSX runtime does to an element's props before React sees them. */
import { lang, t } from "./translate.ts";

/** Attributes people read. Translated on DOM elements only: a component's own props reach one eventually. */
const READ = ["title", "placeholder", "aria-label", "alt", "label"];
const plain = (c: unknown) => c == null || typeof c === "string" || typeof c === "number" || typeof c === "boolean";

/** Translate each stretch of text and values as one sentence, keeping the array's length so React keeps its siblings. */
export const children = (c: unknown, tr = t): unknown => {
  if (typeof c === "string") return tr(c);
  if (!Array.isArray(c)) return c;
  const out = [...c];
  for (let from = 0, to = 0; from < c.length; from = to + 1) {
    for (to = from; to < c.length && plain(c[to]); ) to++;
    const run = c.slice(from, to),
      first = run.findIndex((x) => typeof x === "string");
    if (first < 0) continue;
    const text = run.map((x) => (typeof x === "boolean" || x == null ? "" : x)).join(""),
      said = tr(text);
    if (said !== text) run.forEach((_, i) => (out[from + i] = i === first ? said : null));
  }
  return out;
};

export const props = (type: unknown, p: any, isStatic: boolean, tr = t, on = lang !== "en") => {
  // <pre> holds data: model output, files, JSON
  if (!on || !p || p.translate === "no" || type === "pre") return p;
  const next = { ...p };
  // an option without a value submits its text: keep the English one
  if (type === "option" && next.value === undefined && next.children !== undefined) next.value = [next.children].flat().join("");
  // a list built by map() holds people's data: only text written in the component (static children) is joined into sentences
  if (next.children !== undefined && (isStatic || typeof next.children === "string"))
    next.children = typeof next.children === "string" && typeof type !== "string" ? tr.exact(next.children) : children(next.children, tr);
  // links and Radix parts create their elements inside node_modules, out of this runtime's reach: translate what is handed to them too
  for (const k of READ) if (typeof next[k] === "string") next[k] = typeof type === "string" ? tr(next[k]) : tr.exact(next[k]);
  return next;
};
