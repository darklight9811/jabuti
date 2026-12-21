import { expect, test } from "bun:test";
import { canMove, parentOf, under } from "./tree";

const nodes = [{ id: "f" }, { id: "a", parent: "f" }, { id: "b", parent: "a" }, { id: "c" }, { id: "lost", parent: "gone" }];

test("a node cannot be moved into itself or into what is under it", () => {
  expect(under(nodes, "b", "f")).toBe(true);
  expect(canMove(nodes, "f", "b")).toBe(false);
  expect(canMove(nodes, "a", "a")).toBe(false);
  expect(canMove(nodes, "b", "c")).toBe(true);
  expect(canMove(nodes, "b", undefined)).toBe(true);
});
test("a node whose parent is gone belongs to the top", () => {
  expect(parentOf(nodes, nodes[4]!)).toBeUndefined();
  expect(parentOf(nodes, nodes[1]!)).toBe("f");
});
