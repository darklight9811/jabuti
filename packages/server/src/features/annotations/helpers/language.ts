import { langOf } from "../../bilingual/index.ts";
import type { Instruction } from "../io/store.ts";

/** Prose of a response with code removed (fenced blocks and obvious code lines), so a PT answer wrapped around English identifiers is judged by its prose. */
const prose = (s: string) => s.replace(/```[\s\S]*?```/g, " ").replace(/`[^`]*`/g, " ");

/** Language a response should be in: what the item says, else the prompt's language. */
export const expectedLang = (i: Pick<Instruction, "prompt" | "lang" | "responseLang">) => i.responseLang ?? i.lang ?? langOf(i.prompt);

/** Language-ID based checks on one instruction item. Returns the problems found (empty = consistent). */
export const checkLanguage = (i: Instruction, all: Instruction[] = []) => {
  const out: string[] = [],
    want = expectedLang(i),
    got = langOf(prose(i.response)),
    promptLang = i.lang ?? langOf(i.prompt);
  if (want === "pt" || want === "en") {
    if (i.behavior === "code-comments") {
      const c = (i.response.match(/(?:\/\/|#)\s*(.+)/g) ?? []).join(" ");
      if (c && langOf(c) !== want && langOf(c) !== "unknown") out.push(`comments are ${langOf(c)}, expected ${want}`);
    } else if (got !== want && got !== "unknown") out.push(`response is ${got}, expected ${want}`);
  }
  if ((!i.behavior || i.behavior === "match") && i.responseLang && i.responseLang !== promptLang) out.push("behavior 'match' but response language differs from prompt");
  if (i.behavior === "switch" && want === promptLang) out.push("behavior 'switch' but response language equals prompt language");
  if (i.pairOf) {
    const p = all.find((x) => x.id === i.pairOf);
    if (!p) out.push("pair not found");
    else if (langOf(p.prompt) === promptLang && !(p.lang && p.lang !== promptLang)) out.push("paired item is in the same language");
  }
  return out;
};

/** Eval items for language matching from approved instructions: the model must answer in the expected language. Switch/read-en items expect the other language than the prompt. */
export const languageEvalItems = (items: Instruction[]) =>
  items
    .filter((i) => i.status === "approved" && !checkLanguage(i, items).length)
    .map((i) => ({ prompt: i.prompt, expect: expectedLang(i), meta: { lang: i.lang ?? langOf(i.prompt), category: i.behavior ?? "match" } }));
