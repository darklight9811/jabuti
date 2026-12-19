import { b2u, BPE, PRETOKENIZE, rust } from "./bpe.ts";

export interface Corpus {
  texts: Iterable<string>;
  /** relative influence on the merges, independent of how much text there is */ weight?: number;
}

const toWord = (m: string) => [...new TextEncoder().encode(m)].map((b) => b2u.get(b)!).join("");

/** Train a byte-level BPE (GPT-2 compatible output) on weighted corpora, optionally *extending* `base`: its ids and merges are kept, new merges and tokens are appended, so a model trained on the base vocab still reads the old ids.
 *  Deterministic: ties broken lexicographically. */
export const trainBPEWeighted = (id: string, corpora: Corpus[], vocabSize: number, base?: BPE): BPE => {
  const per = corpora.map((c) => {
    const f = new Map<string, number>();
    let mass = 0;
    for (const t of c.texts)
      for (const m of t.match(PRETOKENIZE) ?? []) {
        const w = toWord(m);
        f.set(w, (f.get(w) ?? 0) + 1);
        mass++;
      }
    return { f, mass, weight: c.weight ?? 1 };
  });
  const total = per.reduce((n, p) => n + p.mass, 0),
    wsum = per.reduce((n, p) => n + p.weight, 0),
    freq = new Map<string, number>();
  for (const p of per) for (const [w, n] of p.f) freq.set(w, (freq.get(w) ?? 0) + (per.length === 1 ? n : (n * (p.weight / wsum) * total) / Math.max(1, p.mass)));
  const vocab: Record<string, number> = base ? { ...base.vocab } : {},
    merges: [string, string][] = base ? [...base.merges] : [];
  if (!base) for (let b = 0; b < 256; b++) vocab[b2u.get(b)!] = b;
  let size = Object.keys(vocab).length;
  const banned = new Set<string>();
  const words = [...freq].map(([w, n]) => ({ s: base ? base.tokensOf(w) : [...w], n }));
  const lib = rust();
  if (lib) {
    // the same loop in Rust (native/src/bpe.rs): identical merges, the TypeScript below stays as the fallback and the reference
    const inp = new TextEncoder().encode(Object.keys(vocab).join(" ") + "\n" + words.map((w) => `${w.n} ${w.s.join(" ")}`).join("\n"));
    const h = lib.jb_bpe_train(inp, inp.length, vocabSize) as never,
      out = new Uint8Array(lib.jb_buf_len(h));
    lib.jb_buf_take(h, out);
    for (const line of new TextDecoder().decode(out).split("\n"))
      if (line) {
        const [a, b] = line.split(" ") as [string, string];
        merges.push([a, b]);
        vocab[a + b] = size++;
      }
    return new BPE(id, vocab, merges);
  }
  while (size < vocabSize) {
    const pairs = new Map<string, number>();
    for (const { s, n } of words)
      for (let i = 0; i < s.length - 1; i++) {
        const k = `${s[i]} ${s[i + 1]}`;
        pairs.set(k, (pairs.get(k) ?? 0) + n);
      }
    let best = "",
      bn = 1; // a pair seen once teaches nothing
    for (const [k, n] of pairs)
      if (!banned.has(k) && (n > bn || (n === bn && best && k < best))) {
        best = k;
        bn = n;
      }
    if (!best) break;
    const [a, b] = best.split(" ") as [string, string],
      m = a + b;
    if (vocab[m] !== undefined) {
      banned.add(best);
      continue;
    } // that string is already a base token (reached another way): skip this pair
    merges.push([a, b]);
    vocab[m] = size++;
    for (const w of words) {
      if (w.s.length < 2) continue;
      const next: string[] = [];
      for (let i = 0; i < w.s.length; i++) w.s[i] === a && w.s[i + 1] === b ? (next.push(m), i++) : next.push(w.s[i]!);
      w.s = next;
    }
  }
  return new BPE(id, vocab, merges);
};

export const trainBPE = (id: string, texts: Iterable<string>, vocabSize: number): BPE => trainBPEWeighted(id, [{ texts }], vocabSize);

/** Tokens per character of each named text: lower = cheaper to train on and more context per window. */
export const efficiency = (t: { encode(s: string): ArrayLike<number> }, texts: Record<string, string>) =>
  Object.fromEntries(Object.entries(texts).map(([k, s]) => [k, t.encode(s).length / Math.max(1, s.length)]));
