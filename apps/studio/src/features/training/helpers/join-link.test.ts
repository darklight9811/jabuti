import { expect, test } from "bun:test";
import { joinLink, splitJoinLink } from "./join-link.ts";

test("a shared join link comes apart into the address and the key", () => {
  expect(splitJoinLink(joinLink("http://192.168.0.10:3000/", "a+b/c="))).toEqual({ url: "http://192.168.0.10:3000", key: "a+b/c=" });
  expect(splitJoinLink(" 192.168.0.10:3000/?key=abc ")).toEqual({ url: "192.168.0.10:3000", key: "abc" });
  expect(splitJoinLink("http://host:3000")).toEqual({ url: "http://host:3000" });
});
