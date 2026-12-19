/** A level is as many steps as fit in about an hour, so a run can be done one sitting at a time. */
export const LEVEL_MS = 3600_000;

/** Steps per level, from the pace of the last 20 steps (rounded to two digits); 0 while there are not enough to tell. */
export const levelSteps = (history: { at: number }[]) => {
  if (history.length < 21) return 0;
  const perStep = (history.at(-1)!.at - history.at(-21)!.at) / 20,
    n = Math.max(1, Math.round(LEVEL_MS / Math.max(1, perStep))),
    unit = 10 ** Math.max(0, Math.floor(Math.log10(n)) - 1);
  return Math.round(n / unit) * unit;
};

export const levelOf = (step: number, size: number, total: number) => {
  if (!size) return null;
  const levels = Math.ceil(total / size);
  return { level: Math.min(levels, Math.floor(step / size) + 1), levels, steps: size };
};
