import type { Mixture, MixtureRef } from "@/features/workspace/domain/schemas";

export type SourceEntry = Exclude<Mixture["entries"][number], MixtureRef>;
export const isRef = (e: Mixture["entries"][number]): e is MixtureRef => "mixture" in e;

/** The parts of a mixture that are datasets, not other mixtures. */
export const sourcesOf = (entries: Mixture["entries"]) => entries.filter((e): e is SourceEntry => !isRef(e));

/** Whether mixture `outer` has `inner` somewhere inside it, however deep. */
export const contains = (mixes: Mixture[], outer: string, inner: string, seen = new Set<string>()): boolean => {
  if (seen.has(outer)) return false;
  seen.add(outer);
  return (mixes.find((m) => m.id === outer)?.entries ?? []).some((e) => isRef(e) && (e.mixture === inner || contains(mixes, e.mixture, inner, seen)));
};

/** The mixtures that may join `id` as a part: not itself, and not one that already has it inside (that would be a loop), nor one already in it. */
export const joinable = (mixes: Mixture[], id: string) => {
  const here = mixes.find((m) => m.id === id);
  return mixes.filter((m) => m.id !== id && !contains(mixes, m.id, id) && !here?.entries.some((e) => isRef(e) && e.mixture === m.id));
};
