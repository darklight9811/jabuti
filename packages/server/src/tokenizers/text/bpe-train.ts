import { b2u, BPE, PRETOKENIZE } from "./bpe.ts";

/** Train a byte-level BPE (GPT-2 compatible output) on raw texts. Deterministic: ties broken lexicographically. */
export const trainBPE = (id: string, texts: Iterable<string>, vocabSize: number): BPE => {
  const freq = new Map<string, number>();
  for (const t of texts) for (const m of t.match(PRETOKENIZE) ?? []) {
    const w = [...new TextEncoder().encode(m)].map((b) => b2u.get(b)!).join("");
    freq.set(w, (freq.get(w) ?? 0) + 1);
  }
  const words = [...freq].map(([w, n]) => ({ s: [...w], n }));
  const vocab: Record<string, number> = {};
  for (let b = 0; b < 256; b++) vocab[b2u.get(b)!] = b;
  const merges: [string, string][] = [];
  while (Object.keys(vocab).length < vocabSize) {
    const pairs = new Map<string, number>();
    for (const { s, n } of words) for (let i = 0; i < s.length - 1; i++) { const k = `${s[i]} ${s[i + 1]}`; pairs.set(k, (pairs.get(k) ?? 0) + n); }
    let best = "", bn = 1; // a pair seen once teaches nothing
    for (const [k, n] of pairs) if (n > bn || (n === bn && best && k < best)) { best = k; bn = n; }
    if (!best) break;
    const [a, b] = best.split(" ") as [string, string], m = a + b;
    merges.push([a, b]);
    vocab[m] = Object.keys(vocab).length;
    for (const w of words) {
      if (w.s.length < 2) continue;
      const next: string[] = [];
      for (let i = 0; i < w.s.length; i++) w.s[i] === a && w.s[i + 1] === b ? (next.push(m), i++) : next.push(w.s[i]!);
      w.s = next;
    }
  }
  return new BPE(id, vocab, merges);
};
