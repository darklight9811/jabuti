/** "a, b ,c" -> ["a","b","c"] */
export const list = (v: string) =>
  v
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
