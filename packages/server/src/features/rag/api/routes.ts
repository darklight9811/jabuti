import { loadWorkspace } from "../../datasets/index.ts";
import { searchSources } from "../app/search.ts";
import { json, type Ctx } from "../../../context.ts";

/** HTTP routes of the rag feature; `undefined` means "not mine". */
export const routes =
  (c: Ctx) =>
  async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
    const { workspacePath } = c;
    switch (key) {
      case "POST /api/rag/search": {
        // keyword search over text datasets, for the chat's "use my data"
        const all = (await loadWorkspace(workspacePath)).sources,
          want = Array.isArray(body.sources) ? body.sources.map(String) : null;
        return json({ hits: await searchSources(want ? all.filter((c) => want.includes(c.id)) : all, String(body.query ?? ""), +body.k || 3) });
      }
    }
  };
