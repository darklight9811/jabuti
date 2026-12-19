import type { Node } from "../domain/protocol.ts";
import { httpHandler } from "./transports/http.ts";
import { wsRoutes } from "./transports/ws.ts";
import { hasKey } from "../../auth/index.ts";

/** One port, both transports: HTTP routes + WebSocket at /ws. */
export const serve = (c: Node, port = 0, key = process.env.JABUTI_JOIN_KEY) => {
  const http = httpHandler(c),
    { upgrade, websocket } = wsRoutes(c);
  return Bun.serve({
    port,
    websocket,
    async fetch(req, s) {
      if (!hasKey(req, key)) return new Response("join key required", { status: 401 });
      if (upgrade(req, s)) return undefined;
      return (await http(req)) ?? new Response("not found", { status: 404 });
    },
  });
};
