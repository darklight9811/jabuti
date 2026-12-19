const words = (t: string) =>
  t
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
const hash = (s: string, seed: number) => {
  let x = seed ^ 0x811c9dc5;
  for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619);
  return x >>> 0;
};
const ROWS = 2,
  BANDS = 8; // 16 min-hashes in 8 bands of 2: two paragraphs share a bucket with probability 1-(1-j^2)^8 (j = their Jaccard similarity), so ~0.8+ similar ones almost always meet

/** Near-duplicate filter: call it with each paragraph in order; true means "a paragraph at least `threshold` similar (Jaccard over 3-word shingles) was already kept". LSH buckets keep it near-linear instead of comparing every pair. */
export const nearSeen = (threshold: number) => {
  const buckets = new Map<string, number[]>(),
    kept: Set<string>[] = [];
  return (text: string) => {
    const w = words(text),
      sh = new Set<string>();
    if (w.length < 3) sh.add(w.join(" "));
    else for (let i = 0; i + 3 <= w.length; i++) sh.add(w.slice(i, i + 3).join(" "));
    if (sh.has("")) return false; // nothing to compare (punctuation only)
    const sig = Array.from({ length: ROWS * BANDS }, (_, k) => {
      let m = Infinity;
      for (const s of sh) m = Math.min(m, hash(s, k + 1));
      return m;
    });
    const keys = Array.from({ length: BANDS }, (_, b) => `${b}:${sig.slice(b * ROWS, b * ROWS + ROWS).join(",")}`);
    for (const k of keys)
      for (const i of buckets.get(k) ?? []) {
        const o = kept[i]!;
        let n = 0;
        for (const s of sh) if (o.has(s)) n++;
        if (n / (sh.size + o.size - n) >= threshold) return true;
      }
    const i = kept.push(sh) - 1;
    for (const k of keys) buckets.set(k, [...(buckets.get(k) ?? []), i]);
    return false;
  };
};
