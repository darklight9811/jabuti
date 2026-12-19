import { runQuality } from "../index.ts";
import { json, type Ctx } from "../../../context.ts";

/** HTTP routes of the quality feature; `undefined` means "not mine". */
export const routes =
  (c: Ctx) =>
  async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
    switch (key) {
      case "GET /api/quality":
        return json(runQuality());
    }
  };
