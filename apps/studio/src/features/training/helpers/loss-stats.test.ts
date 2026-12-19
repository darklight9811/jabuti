import { expect, test } from "bun:test";
import { histogram, lossStats, parseLossCsv, stretches } from "./loss-stats";

test("loss statistics from the CSV", () => {
  const losses = parseLossCsv("step,loss\n0,4\n1,3\n2,2\n3,1\n");
  expect(losses).toEqual([4, 3, 2, 1]);
  expect(lossStats(losses)).toMatchObject({ first: 4, last: 1, min: 1, minStep: 3, max: 4, mean: 2.5, end: 1, drop: 0.75, lateDrop: 0.5 });
  expect(stretches(losses, 2)).toEqual([
    { from: 0, to: 1, mean: 3.5 },
    { from: 2, to: 3, mean: 1.5 },
  ]);
  expect(histogram(losses, 3).map((b) => b.count)).toEqual([1, 1, 2]);
  expect(histogram([2, 2])).toEqual([{ from: 2, to: 3, count: 2 }]);
});
