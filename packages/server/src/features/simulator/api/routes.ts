import { demoJob, peer, scaling, simulate } from "../index.ts";
import { json, type Ctx } from "../../../context.ts";

/** HTTP routes of the simulator feature; `undefined` means "not mine". */
export const routes =
  (c: Ctx) =>
  async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
    const { syncOpts } = c;
    switch (key) {
      case "POST /api/sim": {
        const n = Math.min(64, Math.max(1, +body.peers || 8)),
          sjob = demoJob({ steps: Math.min(200, +body.steps || 12), ...syncOpts(body) });
        const profile = { latencyMs: +body.latency || 0, jitterMs: +body.jitter || 0, dropRate: +body.drop || 0 };
        const peers = Array.from({ length: n }, (_, i) => peer(profile)),
          t = +body.timeout || 300;
        const report = await simulate({ job: sjob, strategy: body.strategy, peers, timeoutMs: t, tree: Math.min(16, +body.tree || 0) });
        const faulty = profile.dropRate > 0,
          control = faulty
            ? await simulate({
                job: sjob,
                strategy: body.strategy,
                peers: peers.map(() => peer({ latencyMs: profile.latencyMs, jitterMs: profile.jitterMs })),
                timeoutMs: t,
                tree: Math.min(16, +body.tree || 0),
              })
            : null;
        const fin = (x: number) => (Number.isFinite(x) ? x : null); // NaN is not JSON
        const slim = (r: typeof report) => ({ ...r, finalLoss: fin(r.finalLoss), history: r.history.map((h) => ({ step: h.step, loss: fin(h.loss) })) });
        return json({ report: slim(report), control: control && slim(control) });
      }
      case "POST /api/sim/scaling": {
        const counts = (body.counts as number[]).map((x) => Math.min(64, +x)).filter(Boolean);
        return json(await scaling({ job: demoJob({ steps: Math.min(100, +body.steps || 8), ...syncOpts(body) }), strategy: body.strategy, counts, profile: { latencyMs: +body.latency || 0 } }));
      }
    }
  };
