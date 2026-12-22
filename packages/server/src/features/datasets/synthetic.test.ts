import { expect, test } from "bun:test";
import { openSource } from "./index.ts";

const read = (code: string, count: number) => Array.fromAsync(openSource({ id: "r", kind: "synthetic", modality: "text", code, count }).samples(), (s) => s.raw as string);

test("runs the code once per sample, with faker, the same data every time", async () => {
  const code = "return `${row} ${faker.person.firstName()} ${fakerPT_BR.location.city()}`",
    a = await read(code, 3);
  expect(a.map((x) => x.split(" ")[0])).toEqual(["0", "1", "2"]);
  expect(await read(code, 3)).toEqual(a);
  expect(await read("return { n: row }", 1)).toEqual(['{"n":0}']);
});

test("the sandbox reaches nothing of the host and stops endless code", async () => {
  expect(await read("return typeof process + typeof Bun + typeof fetch + typeof require", 1)).toEqual(["undefined".repeat(4)]);
  await expect(read("while (true) {}", 1)).rejects.toThrow("longer than");
  await expect(read("return 'x'", 0)).rejects.toThrow("runs");
});
