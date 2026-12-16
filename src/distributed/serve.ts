import type { Coordinator } from "./coordinator.ts";
import { httpHandler } from "./transports/http.ts";
import { wsRoutes } from "./transports/ws.ts";

/** One port, both transports: HTTP routes + WebSocket at /ws. */
export const serve = (c: Coordinator, port = 0) => {
  const http = httpHandler(c), { upgrade, websocket } = wsRoutes(c);
  return Bun.serve({
    port,
    websocket,
    async fetch(req, s) {
      if (upgrade(req, s)) return undefined;
      return (await http(req)) ?? new Response("not found", { status: 404 });
    },
  });
};
