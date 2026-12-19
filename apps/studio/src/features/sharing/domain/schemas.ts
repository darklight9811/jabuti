import { type } from "arktype";

export const Chunks = type({
  peers: "string[]",
  self: "string",
  refs: type({ ref: "string", name: "string", kind: "string", size: "number", chunks: "number", seeders: "string[]" }).array(),
  downloads: type({ ref: "string", status: "string", done: "number", total: "number", bytes: "number", fromPeer: "Record<string, number>", "error?": "string" }).array(),
});
export const Ref = type({ ref: "string" });
