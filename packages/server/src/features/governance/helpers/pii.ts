import { vec } from "../../native/vec.ts";

export type PiiKind = "cpf" | "cnpj" | "email" | "phone";
export interface Finding {
  kind: PiiKind;
  start: number;
  end: number;
  text: string;
}

const digits = (s: string) => s.replace(/\D/g, "");
const dv = (d: string, n: number) => {
  let s = 0;
  for (let i = 0; i < n; i++) s += +d[i]! * (n + 1 - i);
  return ((s * 10) % 11) % 10;
};
const cpfOk = (s: string) => {
  const d = digits(s);
  return d.length === 11 && !/^(\d)\1+$/.test(d) && dv(d, 9) === +d[9]! && dv(d, 10) === +d[10]!;
};
const cnpjOk = (s: string) => {
  const d = digits(s);
  if (d.length !== 14 || /^(\d)\1+$/.test(d)) return false;
  const calc = (n: number) => {
    const w = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const r = w.reduce((a, x, i) => a + x * +d[i]!, 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === +d[12]! && calc(13) === +d[13]!;
};

// Checked in this order; an earlier match claims its span.
const detectors: [PiiKind, RegExp, (s: string) => boolean][] = [
  ["cnpj", /(?<!\d)\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?!\d)/g, cnpjOk],
  ["cpf", /(?<!\d)\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/g, cpfOk],
  ["email", /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, () => true],
  ["phone", /(?<!\d)(?:\+55\s?)?(?:\(\d{2}\)|\d{2})\s?9?\d{4}[-\s]?\d{4}(?!\d)/g, () => true],
];

/** ponytail: regex only. Catches structured identifiers; misses names, addresses, RG. Add an NER model when needed. */
export const scanText = (text: string): Finding[] => {
  const out: Finding[] = [];
  for (const [kind, re, ok] of detectors)
    for (const m of text.matchAll(re)) {
      const start = m.index!,
        end = start + m[0].length;
      if (ok(m[0]) && !out.some((f) => start < f.end && f.start < end)) out.push({ kind, start, end, text: m[0] });
    }
  return out.sort((a, b) => a.start - b.start);
};

/** How many findings, and the text with them redacted: one pass in Rust when the library is built (same result as `scanText` + `redact`), otherwise the two TypeScript steps. */
export const scanRedact = (text: string): { n: number; text: string } => {
  const r = vec();
  if (r) return r.pii(text);
  const f = scanText(text);
  return { n: f.length, text: f.length ? redact(text, f) : text };
};

export const redact = (text: string, findings = scanText(text)) => {
  let out = "",
    at = 0;
  for (const f of findings) {
    out += text.slice(at, f.start) + `[${f.kind.toUpperCase()}]`;
    at = f.end;
  }
  return out + text.slice(at);
};
