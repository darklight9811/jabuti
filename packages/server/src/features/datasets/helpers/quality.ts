import { scanText } from "../../governance/index.ts";
import { langOf } from "../../bilingual/index.ts";
import { openSource, norm } from "../io/sources.ts";
import type { SourceConfig } from "../domain/source.ts";
import { nearSeen } from "./near.ts";

const MAX_SAMPLES = 20_000,
  MAX_CHARS = 10_000_000,
  MAX_NEAR = 5_000,
  SHORT = 20;

/** How much a fully failed check takes off the score: a fraction of what is left. */
const WEIGHTS: Record<string, number> = { duplicates: 1, near: 0.7, short: 0.5, symbols: 0.5, encoding: 1, html: 0.7, pii: 0.5, repetitive: 0.5 };

/** 100 is nothing found. Each check takes its share of what the others left, by the fraction of samples it hit; repetitive wording only counts past its limit. */
export const scoreOf = (checks: Pick<Check, "id" | "value" | "limit">[]) =>
  Math.round(100 * checks.reduce((left, c) => left * (1 - WEIGHTS[c.id]! * (c.id === "repetitive" ? Math.max(0, c.value - c.limit) / (1 - c.limit) : c.value)), 1));

/** One thing measured. `value` is a fraction of the samples (of the text, for `repetitive`: how much gzip takes away); `bad` when past `limit`. */
export interface Check {
  id: string;
  label: string;
  hint: string;
  value: number;
  limit: number;
  bad: boolean;
  example?: string;
}

/** What can be told about a text corpus without training on it: repeats, noise and personal data, over its first samples as training would read them
 *  (so what dedup, PII and the deletion list already remove is not counted).
 *  ponytail: heuristics with fixed limits, and the first samples rather than a random draw; a held-out perplexity or a model judge would be the next step. */
export const qualityReport = async (c: SourceConfig) => {
  if (c.modality !== "text") throw new Error("the quality check reads text datasets only");
  const seen = new Set<string>(),
    near = nearSeen(0.8),
    langs: Record<string, number> = {},
    lengths: number[] = [],
    hits = new Map<string, { n: number; example: string }>();
  const hit = (id: string, text: string) => {
    const h = hits.get(id);
    if (h) h.n++;
    else hits.set(id, { n: 1, example: text.slice(0, 200) });
  };
  let chars = 0,
    nearChecked = 0,
    all = "",
    truncated = false;
  for await (const s of openSource(c).samples()) {
    if (lengths.length >= MAX_SAMPLES || chars >= MAX_CHARS) {
      truncated = true;
      break;
    }
    const t = String(s.raw),
      key = norm(t),
      lang = langOf(t.slice(0, 4000));
    lengths.push(t.length);
    chars += t.length;
    if (all.length < 1_000_000) all += `${t.slice(0, 20_000)}\n`;
    langs[lang] = (langs[lang] ?? 0) + 1;
    if (seen.has(key)) hit("duplicates", t);
    else {
      seen.add(key);
      if (nearChecked < MAX_NEAR) {
        nearChecked++;
        if (near(t.slice(0, 4000))) hit("near", t);
      }
    }
    if (t.trim().length < SHORT) hit("short", t);
    if ((t.match(/[\p{L}\s]/gu)?.length ?? 0) < t.length * 0.6) hit("symbols", t);
    if (/\uFFFD|Ã[\u0080-\u00BF]|â€/.test(t)) hit("encoding", t);
    if (/<\/?(div|span|p|br|a|table|td|li|script)\b[^>]*>|&(nbsp|amp|lt|gt|quot);/i.test(t)) hit("html", t);
    if (scanText(t).length) hit("pii", t);
    if (lengths.length % 200 === 0) await Bun.sleep(0); // let the server answer other requests
  }
  const n = lengths.length;
  if (!n) throw new Error("this dataset has no samples");
  const check = (id: string, label: string, hint: string, limit: number, of = n): Check => {
    const h = hits.get(id),
      value = (h?.n ?? 0) / of;
    return { id, label, hint, value, limit, bad: value > limit, example: h?.example };
  };
  const checks = [
    check("duplicates", "Repeated samples", "The same text more than once. The model memorizes it instead of learning from it.", 0.05),
    check("near", "Near-identical samples", "Texts at least 80% alike, such as one template with a few words changed.", 0.1, nearChecked || 1),
    check("short", "Very short samples", "Under 20 characters: usually headers, menu items or extraction leftovers.", 0.1),
    check("symbols", "Mostly symbols or numbers", "Tables, logs or markup rather than prose.", 0.05),
    check("encoding", "Broken characters", "Text read with the wrong encoding. Fix it at the source.", 0.01),
    check("html", "Leftover HTML", "Tags or entities that were not stripped from a web page.", 0.02),
    check("pii", "Personal data", "E-mails, phone numbers, CPF or CNPJ. The model can repeat them.", 0),
  ];
  // code is full of symbols by nature: a corpus that is mostly code is not judged on them
  if ((langs.code ?? 0) > n / 2) checks.splice(0, checks.length, ...checks.filter((x) => x.id !== "symbols"));
  // under a few KB gzip's own overhead decides the ratio
  if (all.length > 5_000) {
    const value = Math.max(0, 1 - Bun.gzipSync(all).length / Buffer.byteLength(all));
    checks.push({
      id: "repetitive",
      label: "Repetitive wording",
      hint: "How much the text compresses. Ordinary prose stays well under 80%; more means the same phrases over and over.",
      value,
      limit: 0.8,
      bad: value > 0.8,
      example: undefined,
    });
  }
  lengths.sort((a, b) => a - b);
  return { score: scoreOf(checks), samples: n, chars, median: lengths[n >> 1]!, truncated, languages: langs, checks };
};
