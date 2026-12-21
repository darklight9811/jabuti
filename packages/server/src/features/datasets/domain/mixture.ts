import type { FlatMixture, Mixture, MixtureEntry, SourceEntry } from "./source.ts";

export const isRef = (e: SourceEntry | MixtureEntry): e is MixtureEntry => "mixture" in e;

/** Why a set of mixtures cannot be used, or undefined: a nested mixture that does not exist, or one that ends up containing itself. */
export const checkMixtures = (mixtures: Mixture[]): string | undefined => {
  const by = new Map(mixtures.map((m) => [m.id, m]));
  const walk = (id: string, stack: string[]): string | undefined => {
    for (const e of by.get(id)!.entries) {
      if (!isRef(e)) continue;
      if (!by.has(e.mixture)) return `mixture ${id} contains ${e.mixture}, which does not exist`;
      if (stack.includes(e.mixture)) return `mixtures cannot contain themselves: ${[...stack, e.mixture].join(" > ")}`;
      const bad = walk(e.mixture, [...stack, e.mixture]);
      if (bad) return bad;
    }
  };
  for (const m of mixtures) {
    const bad = walk(m.id, [m.id]);
    if (bad) return bad;
  }
};

/** The mixture `id` with every nested mixture replaced by its sources. A nested mixture fills the share its weight says, split between its own sources by their weights (start and end of the curriculum each), so the batcher sees one flat recipe. */
export const resolveMixture = (mixtures: Mixture[], id: string): FlatMixture => {
  const find = (x: string) => {
    const m = mixtures.find((y) => y.id === x);
    if (!m) throw new Error(`unknown mixture ${x}`);
    return m;
  };
  const flat = (m: Mixture, stack: string[]): SourceEntry[] =>
    m.entries.flatMap((e) => {
      if (!isRef(e)) return [e];
      if (stack.includes(e.mixture)) throw new Error(`mixtures cannot contain themselves: ${[...stack, e.mixture].join(" > ")}`);
      const parts = flat(find(e.mixture), [...stack, e.mixture]),
        w0 = e.weight,
        w1 = e.weightEnd ?? e.weight,
        t0 = parts.reduce((n, p) => n + p.weight, 0),
        t1 = parts.reduce((n, p) => n + (p.weightEnd ?? p.weight), 0);
      if ((w0 > 0 && !(t0 > 0)) || (w1 > 0 && !(t1 > 0))) throw new Error(`mixture ${m.id}: the mixture ${e.mixture} inside it has no weight`);
      return parts.map((p) => ({ ...p, weight: t0 > 0 ? (w0 * p.weight) / t0 : 0, weightEnd: t1 > 0 ? (w1 * (p.weightEnd ?? p.weight)) / t1 : 0 }));
    });
  const m = find(id);
  return { ...m, entries: flat(m, [id]) };
};
