import { checkLicences, releaseBlockers } from "../index.ts";
import { record } from "../../evals/index.ts";
import { json, type Ctx } from "../../../context.ts";

/** HTTP routes of the charter feature; `undefined` means "not mine". */
export const routes =
  (c: Ctx) =>
  async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
    switch (key) {
      case "POST /api/charter/licences":
        return json(checkLicences(body.inputs ?? [], { license: String(body.license ?? "Apache-2.0"), commercialUse: body.commercialUse !== false }));
      case "POST /api/charter/release-check":
        return json({ blockers: releaseBlockers(body.record) });
    }
  };
