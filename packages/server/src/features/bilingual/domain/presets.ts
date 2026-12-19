/** Target share of each language in a mixture (fractions of sequences, therefore of tokens). */
export const PRESETS: Record<string, Record<string, number>> = {
  "adapt-to-PT-BR": { pt: 0.6, en: 0.25, code: 0.1, parallel: 0.05 }, // keeps an English/code replay slice so adaptation does not forget them
  "bilingual-balanced": { pt: 0.4, en: 0.4, code: 0.2 },
  "from-scratch-bilingual": { pt: 0.45, en: 0.4, code: 0.15 },
};

export const normalize = (t: Record<string, number>) => {
  const s = Object.values(t).reduce((a, b) => a + b, 0) || 1;
  return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v / s]));
};
