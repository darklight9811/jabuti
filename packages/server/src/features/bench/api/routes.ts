import { backends } from "../../tensor/index.ts";
import { bench, chromeTrace, matmulBench, opBench } from "../index.ts";
import { estimateStep } from "../app/speed.ts";
import { get } from "../../tokenizers/index.ts";
import { json, type Ctx } from "../../../context.ts";

/** HTTP routes of the bench feature; `undefined` means "not mine". */
export const routes =
  (c: Ctx) =>
  async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
    const { jsonOr, perfPath, perfLive } = c;
    switch (key) {
      case "GET /api/perf":
        return json({ live: perfLive(), runs: await jsonOr<unknown[]>(perfPath, []) });
      case "DELETE /api/perf/run": {
        // drop one recorded run, identified by its timestamp
        const at = +String(q.get("at")),
          runs = await jsonOr<{ at: number }[]>(perfPath, []),
          left = runs.filter((r) => r.at !== at);
        if (left.length === runs.length) throw new Error("no such run");
        await Bun.write(perfPath, JSON.stringify(left));
        return json({ ok: true });
      }
      case "POST /api/perf/micro":
        return json({ matmul: matmulBench(), ops: opBench(), backends: backends().map((be) => ({ id: be.id, matmul: matmulBench(be, [128, 256]) })) });
      case "POST /api/perf/estimate": {
        // seconds per step for a model shape on a backend, from a measured probe
        const { backend, steps, ...shape } = body;
        if (!backends().some((b) => b.id === backend)) throw new Error(`unknown backend ${backend}`);
        const e = estimateStep(backend, { dim: +shape.dim, layers: +shape.layers, ctx: +shape.ctx, batch: +shape.batch, lowMem: !!shape.lowMem, checkpointing: !!shape.checkpointing });
        return json({ ...e, totalSeconds: e.stepSeconds * (+steps || 0) });
      }
      case "GET /api/backends":
        return json(backends().map((be) => be.id));
      case "GET /api/perf/trace":
        return new Response(JSON.stringify(chromeTrace(bench.spans)), { headers: { "content-type": "application/json", "content-disposition": 'attachment; filename="jabuti-trace.json"' } });
    }
  };
