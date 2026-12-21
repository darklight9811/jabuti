import { diagnose, fix } from "../app/diagnose.ts";
import { json, type Ctx } from "../../../context.ts";

/** Can the world reach this server (for workers from anywhere)? Owner only: it can open ports. */
export const routes =
  (c: Ctx) =>
  async (key: string, _q: URLSearchParams, body: any, req?: Request): Promise<Response | undefined> => {
    if (key !== "GET /api/reach" && key !== "POST /api/reach/fix") return;
    if (c.accounts.userOf(req!)?.role !== "owner") return json({ error: "owner only" }, 403);
    if (key === "GET /api/reach") return json(await diagnose());
    await fix(String(body.fix));
    return json(await diagnose());
  };
