import { expect, test } from "bun:test";
import { qualityReport } from "./index.ts";

const report = (code: string, count: number) => qualityReport({ id: "q", kind: "synthetic", modality: "text", code, count });
const bad = async (code: string, count: number) => (await report(code, count)).checks.filter((c) => c.bad).map((c) => c.id);

test("varied prose passes", async () => {
  const good = await report("return faker.lorem.paragraph()", 200);
  expect(good.checks.filter((c) => c.bad)).toEqual([]);
  expect(good.score).toBe(100);
}, 30_000);

test("flags repeats, noise and personal data", async () => {
  expect((await report("return 'The same sentence, over and over again.'", 200)).score).toBeLessThan(10);
  expect(await bad("return 'The same sentence, over and over again.'", 200)).toEqual(["duplicates", "repetitive"]);
  expect(await bad("return 'The total of the day was <br> ' + row + ' 123.456.789 000.111.222 333.444.555 mail@example.com'", 10)).toEqual(["symbols", "html", "pii"]);
}, 30_000);
