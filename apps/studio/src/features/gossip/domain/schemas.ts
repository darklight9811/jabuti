import { type } from "arktype";

export const Swarm = type({
  "round?": "number", "groups?": "string[]",
  "history?": type({ global: "number", spread: "number", groups: "Record<string, number>" }).array(),
  peers: type({ id: "string", group: "string", alive: "boolean", "loss?": "number | null" }).array(),
  "edges?": type(["string", "string"]).array(),
  "published?": type({ ref: "string", step: "number", publisher: "string" }).array(),
});
export type Swarm = typeof Swarm.infer;
