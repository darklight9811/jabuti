import { expect, test } from "bun:test";
import { get, list } from "./index.ts";

test("text/bytes round-trips and is discoverable by modality", () => {
  const t = get("text/bytes");
  expect(t.decode(t.encode("jabuti 🐢"))).toBe("jabuti 🐢");
  expect(list("text").map((x) => x.id)).toContain("text/bytes");
  expect(list("audio")).toEqual([]);
});
