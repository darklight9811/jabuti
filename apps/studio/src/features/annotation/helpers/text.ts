export const short = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n)}…` : s);
/** The models an annotator can ask for answers: the latest run, every run, every base. */
export const modelChoices = (state?: { runs: string[]; bases: string[] }) =>
  [["latest", "latest run"], ...(state?.runs.map((r) => [`run:${r}`, `run ${r}`]) ?? []), ...(state?.bases.map((b) => [`base:${b}`, `base ${b}`]) ?? [])] as [string, string][];
