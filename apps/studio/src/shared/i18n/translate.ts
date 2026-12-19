/**
 * The studio is written in English; the English text is the key. messages.json holds [Portuguese, Chinese] for each.
 * `{0}`, `{1}` stand for values: "Delete {0}?" also matches "Delete my-model?".
 * The JSX runtime next to this file translates what is rendered, so components need no calls. A string that is missing stays English.
 * Put `translate="no"` on an element that shows people's own text (messages, entries, model output).
 */
import messages from "./messages.json";

export const LANGS = { en: "English", pt: "Português", zh: "中文" } as const;
export type Lang = keyof typeof LANGS;

const KEY = "jabuti-lang";
const detect = (): Lang => {
  if (typeof window === "undefined") return "en";
  const l = localStorage.getItem(KEY) ?? navigator.language.slice(0, 2);
  return l in LANGS ? (l as Lang) : "en";
};
export const lang = detect();

export const setLang = (l: Lang) => {
  localStorage.setItem(KEY, l);
  location.reload(); // ponytail: rendered text is not reactive; a reload is simpler than a context through every component
};

export const translator = (l: Lang) => {
  if (l === "en") return Object.assign((s: string) => s, { exact: (s: string) => s });
  const i = l === "pt" ? 0 : 1,
    dict = new Map(Object.entries(messages as Record<string, string[]>).map(([k, v]) => [k, v[i]!]));
  const said = new Set(dict.values()); // rendering can pass a string through twice
  const literal = (k: string) => k.replace(/\{\d+\}/g, "").replace(/\s/g, "").length;
  const patterns = [...dict.keys()]
    .filter((k) => /\{\d+\}/.test(k) && literal(k) >= 2)
    .sort((a, b) => literal(b) - literal(a)) // the most specific first
    .map((k) => ({
      // right after a letter a value can only be a plural "s" or start with a non-letter: "Model{0}" is not "Modelfile"
      re: new RegExp(
        `^${k
          .split(/\{\d+\}/)
          .map((p, i, all) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + (i === all.length - 1 ? "" : /\p{L}$/u.test(p) ? "(s?(?:[^\\p{L}][\\s\\S]*?)?)" : "([\\s\\S]*?)"))
          .join("")}$`,
        "u",
      ),
      to: dict.get(k)!,
    }));
  const t = (s: string): string => {
    const core = s.trim();
    if (!core || said.has(core)) return s;
    let hit = dict.get(core);
    if (hit === undefined)
      for (const p of patterns) {
        const m = p.re.exec(core);
        if (m) {
          hit = p.to.replace(/\{(\d+)\}/g, (_, n) => t(m[+n + 1] ?? ""));
          break;
        }
      }
    return hit === undefined ? s : s.replace(core, () => hit);
  };
  /** For strings that may be people's own: no matching of values inside them. */
  const exact = (s: string) => (dict.has(s.trim()) ? t(s) : s);
  return Object.assign(t, { exact });
};

export const t = translator(lang);

// confirm() and prompt() do not go through JSX
if (typeof window !== "undefined" && lang !== "en") {
  const ask = window.confirm.bind(window),
    input = window.prompt.bind(window);
  window.confirm = (m) => ask(t(m ?? ""));
  window.prompt = (m, d) => input(t(m ?? ""), d);
}
