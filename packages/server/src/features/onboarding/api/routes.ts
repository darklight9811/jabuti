import { allowedNow, defaultLimits, recommend, STEPS, T } from "../index.ts";
import { get } from "../../tokenizers/index.ts";
import { json, type Ctx } from "../../../context.ts";

/** HTTP routes of the onboarding feature; `undefined` means "not mine". */
export const routes =
  (c: Ctx) =>
  async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
    switch (key) {
      case "GET /api/onboarding/steps": {
        const l = q.get("lang") === "pt" ? "pt" : "en";
        return json(STEPS.map((s) => ({ step: s, text: T[s]![l] })));
      }
      case "POST /api/onboarding/recommend":
        return json({ ...recommend(body.hw, body.net), texts: Object.fromEntries(["en", "pt"].map((l) => [l, recommend(body.hw, body.net).notes.map((k) => T[k]![l as "en"])])) });
      case "POST /api/onboarding/schedule":
        return json(allowedNow({ ...defaultLimits, ...(body.limits ?? {}) }, body.ctx));
    }
  };
