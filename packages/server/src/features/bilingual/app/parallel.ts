import { join } from "node:path";
import { rng } from "../../tensor/index.ts";
import { norm } from "../../datasets/io/sources.ts";
import { langOf } from "../helpers/langid.ts";

export interface Pair {
  id: string;
  pt: string;
  en: string;
  license?: string;
  origin?: string;
}
export interface Dropped {
  id: string;
  reason: string;
}

/** Read every *.jsonl under `dir`: one `{id?, pt, en, license?, origin?}` per line. Pair ids default to file:line so they stay stable. */
export const loadPairs = async (dir: string): Promise<Pair[]> => {
  const out: Pair[] = [];
  for (const f of [...new Bun.Glob("*.jsonl").scanSync({ cwd: dir })].sort())
    (await Bun.file(join(dir, f)).text())
      .split("\n")
      .filter(Boolean)
      .forEach((l, i) => {
        const p = JSON.parse(l);
        out.push({ ...p, id: String(p.id ?? `${f}:${i + 1}`) });
      });
  return out;
};

/** Alignment quality filters. Dropped with a reason so the studio can show what was thrown out and why:
 *  missing provenance, empty/too short, identical sides (untranslated), length ratio off (misaligned), a side in the wrong language, duplicates. */
export const filterPairs = (pairs: Pair[], o: { license?: string; origin?: string; minChars?: number; maxRatio?: number } = {}) => {
  const kept: Pair[] = [],
    dropped: Dropped[] = [],
    seen = new Set<string>(),
    min = o.minChars ?? 3,
    maxRatio = o.maxRatio ?? 2.5;
  for (const p of pairs) {
    const no = (reason: string) => dropped.push({ id: p.id, reason });
    const lic = p.license ?? o.license,
      origin = p.origin ?? o.origin;
    if (!lic || !origin) {
      no("missing licence or origin");
      continue;
    }
    if (!p.pt?.trim() || !p.en?.trim() || p.pt.trim().length < min || p.en.trim().length < min) {
      no("empty or too short");
      continue;
    }
    if (norm(p.pt) === norm(p.en)) {
      no("identical sides (untranslated)");
      continue;
    }
    const r = Math.max(p.pt.length, p.en.length) / Math.min(p.pt.length, p.en.length);
    if (r > maxRatio) {
      no(`length ratio ${r.toFixed(1)} (misaligned)`);
      continue;
    }
    const lp = langOf(p.pt),
      le = langOf(p.en);
    if (lp === "en" || le === "pt") {
      no("a side is in the wrong language");
      continue;
    }
    const key = norm(p.pt) + "\u0000" + norm(p.en);
    if (seen.has(key)) {
      no("duplicate pair");
      continue;
    }
    seen.add(key);
    kept.push({ ...p, license: lic, origin });
  }
  return { kept, dropped };
};

/** The training text of a pair, in one or both directions, tagged so the model learns to translate on request. */
export const pairTexts = (p: Pair, dir: "both" | "pt-en" | "en-pt" = "both") => [
  ...(dir !== "en-pt" ? [`[pt] ${p.pt}\n[en] ${p.en}`] : []),
  ...(dir !== "pt-en" ? [`[en] ${p.en}\n[pt] ${p.pt}`] : []),
];

/** Eval items from pairs: translation (pick the right translation among distractors) and cross-lingual retrieval (find the English sentence that matches the Portuguese one). */
export const pairTasks = (pairs: Pair[], n = 50, seed = 1) => {
  const r = rng(seed),
    pick = (not: number) => {
      let j = Math.floor(r() * pairs.length);
      if (j === not) j = (j + 1) % pairs.length;
      return j;
    };
  const translation: object[] = [],
    retrieval: object[] = [];
  for (let k = 0; k < Math.min(n, pairs.length); k++) {
    const i = Math.floor(r() * pairs.length),
      j = pick(i),
      p = pairs[i]!,
      d = pairs[j]!,
      pos = r() < 0.5 ? 0 : 1;
    const cs = pos === 0 ? [p.en, d.en] : [d.en, p.en];
    translation.push({ prompt: `[pt] ${p.pt}\n[en] `, choices: cs, answer: pos, meta: { lang: "pt-en", pair: p.id } });
    const qs = pos === 0 ? [p.pt, d.pt] : [d.pt, p.pt];
    retrieval.push({ prompt: `[en] ${p.en}\n[pt] `, choices: qs, answer: pos, meta: { lang: "en-pt", pair: p.id } });
  }
  return { translation, retrieval };
};
