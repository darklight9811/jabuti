import { buildCard, buildDatasheet, cardBlockers, diffCards, hfFrontMatter, renderCard } from "../index.ts";
import { json, type Ctx } from "../../../context.ts";

/** HTTP routes of the cards feature; `undefined` means "not mine". */
export const routes =
  (c: Ctx) =>
  async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
    switch (key) {
      case "POST /api/cards/build": {
        const c = buildCard(body.release ?? {});
        return json({
          card: c,
          blockers: cardBlockers(c),
          md: { en: renderCard(c, "en"), pt: renderCard(c, "pt") },
          hf: hfFrontMatter(c),
          diff: body.previous ? diffCards(buildCard(body.previous), c) : undefined,
        });
      }
      case "POST /api/cards/datasheet":
        return json(buildDatasheet(body));
    }
  };
