import { NAT_PRESETS, simulateNet } from "../../simulator/index.ts";
import { connect as natConnect, NATS } from "../index.ts";
import { simulate } from "../../simulator/index.ts";
import { json, type Ctx } from "../../../context.ts";

/** HTTP routes of the network feature; `undefined` means "not mine". */
export const routes =
  (c: Ctx) =>
  async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
    const { seed } = c;
    switch (key) {
      case "GET /api/network/presets":
        return json(NAT_PRESETS);
      case "POST /api/network/simulate":
        return json(
          simulateNet({
            peers: Math.min(5000, +body.peers || 1000),
            preset: body.preset?.nat ? body.preset : String(body.preset ?? "home broadband"),
            seed: +body.seed || 1,
            attempts: +body.attempts || undefined,
            badRelays: +body.badRelays || 0,
            rootCapacity: +body.rootCapacity || undefined,
            windowSec: +body.windowSec || undefined,
          }),
        );
      case "GET /api/network/matrix":
        return json({ nats: NATS, matrix: NATS.map((a) => NATS.map((b) => natConnect({ nat: a }, { nat: b }))) });
    }
  };
