export type Lang = "pt" | "en" | "code" | "unknown";

// Small function-word lists: enough to tell PT-BR from EN on sentences, not a general language identifier.
const PT = new Set(
  "a o as os um uma de do da dos das em no na nos nas por para com sem que e é não se mais mas como ao à aos às ou também já foi são ser tem têm há muito você seu sua nosso isso esse essa este esta quando onde porque pelo pela entre sobre até ainda só".split(
    " ",
  ),
);
const EN = new Set(
  "the an of to in is are was were be been and or but not with for on at by from that this it have has had you he she they we i his her their its more also can will would should which when where what who how because into about than then so".split(
    " ",
  ),
);
const CODE = /[{};]|=>|\b(function|const|let|var|return|import|export|class|def|public|static|void|int|if|else|for|while)\b|\(\)|==|!=|<\/?\w+>/g;

/** Rule-based language id for text: PT-BR vs English vs source code. Accents and function words decide; short or mixed text may be "unknown". */
export const langScores = (text: string) => {
  const words = text.toLowerCase().match(/[\p{L}']+/gu) ?? [];
  let pt = 0,
    en = 0;
  for (const w of words) {
    if (PT.has(w)) pt++;
    if (EN.has(w)) en++;
  }
  pt += (text.match(/[ãõçáéíóúâêôà]/gi) ?? []).length * 0.5;
  const sym = (text.match(CODE) ?? []).length,
    n = Math.max(1, words.length);
  return { pt: pt / n, en: en / n, code: sym / Math.max(1, text.length / 20) };
};

export const langOf = (text: string): Lang => {
  const s = langScores(text);
  if (s.code > 0.6 && s.code > Math.max(s.pt, s.en)) return "code";
  if (s.pt < 0.05 && s.en < 0.05) return s.code > 0.3 ? "code" : "unknown";
  return s.pt > s.en ? "pt" : s.en > s.pt ? "en" : "unknown";
};

/** True when a text mixes both languages in a real way (PT prose carrying English terms, or the reverse): each side contributes at least `min` of the function words. */
export const isCodeSwitched = (text: string, min = 0.08) => {
  const s = langScores(text);
  return s.pt >= min && s.en >= min;
};
