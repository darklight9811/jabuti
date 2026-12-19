export const lines = (v: string) =>
  v
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
export const pairs = (v: string, sep: string) =>
  Object.fromEntries(
    lines(v).map((l) => {
      const i = l.indexOf(sep);
      return i < 0 ? [l, ""] : [l.slice(0, i).trim(), l.slice(i + sep.length).trim()];
    }),
  );
export const show = (o: Record<string, string> | undefined, sep: string) =>
  Object.entries(o ?? {})
    .map(([k, v]) => `${k}${sep}${v}`)
    .join("\n");
export const blank = { id: "", name: "", transport: "stdio", command: "", args: "", env: "", url: "", headers: "" };
