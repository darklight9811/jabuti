import { expect, test } from "bun:test";
import { localize } from "./app/share.ts";

test("a job from another machine never names a file to read on this one", async () => {
  const job = {
    model: { vocab: 256, ctx: 8, dim: 8, heads: 2, layers: 1 },
    seed: 1,
    lr: 0.01,
    steps: 1,
    batch: 1,
    sources: [{ id: "s", kind: "folder" as const, modality: "text" as const, path: "/etc" }],
    mixture: { id: "m", entries: [{ source: "s", weight: 1, tokenizer: "text/bytes" }] },
  };
  await expect(localize(job, "http://host")).rejects.toThrow("does not share source s");
  await expect(localize({ ...job, sources: [{ id: "s", kind: "inline", modality: "text", text: "a" }], base: "/home/me/model.ckpt" }, "http://host")).rejects.toThrow("base model");
  expect((await localize({ ...job, sources: [{ id: "s", kind: "inline", modality: "text", text: "a" }] }, "http://host")).peers).toEqual(["http://host"]);
});
