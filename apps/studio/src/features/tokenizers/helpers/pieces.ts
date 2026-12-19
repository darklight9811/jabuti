/** Group token ids into the chips shown for them: a piece with no characters yet (half of a UTF-8 sequence) joins the next one. */
export const toChips = (ids: number[], pieces: string[]) => {
  const chips: { text: string; ids: number[] }[] = [];
  let pending: number[] = [];
  ids.forEach((id, i) => {
    pending.push(id);
    const text = pieces[i]!;
    if (text !== "") {
      chips.push({ text, ids: pending });
      pending = [];
    }
  });
  if (pending.length) chips.push({ text: "�", ids: pending });
  return chips;
};
/** Make whitespace visible: ↵ newline, ⇥ tab, · for leading and trailing spaces. */
export const showWhitespace = (t: string) =>
  t
    .replace(/\n/g, "↵")
    .replace(/\t/g, "⇥")
    .replace(/^ +| +$/g, (m) => "·".repeat(m.length));
/** "pt:3, en:1" -> [{source:"pt", weight:3}, ...] */
export const parseMix = (s: string) =>
  s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      const [source, w] = x.split(":");
      return { source: source!.trim(), weight: +w! || 1 };
    });
