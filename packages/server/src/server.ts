import { COORDINATOR_LIMITS } from "./features/distributed/index.ts";
import { fileURLToPath } from "node:url";
import { json, makeContext } from "./context.ts";
import { hasKey, workerPath } from "./features/auth/index.ts";
import type { Caller } from "./features/mcp/domain/studio-tools.ts";
import { routes as annotationsRoutes } from "./features/annotations/api/routes.ts";
import { routes as benchRoutes } from "./features/bench/api/routes.ts";
import { routes as bilingualRoutes } from "./features/bilingual/api/routes.ts";
import { routes as cardsRoutes } from "./features/cards/api/routes.ts";
import { routes as charterRoutes } from "./features/charter/api/routes.ts";
import { routes as chunksRoutes } from "./features/chunks/api/routes.ts";
import { routes as datasetsRoutes } from "./features/datasets/api/routes.ts";
import { routes as notificationsRoutes } from "./features/notifications/api/routes.ts";
import { routes as evalsRoutes } from "./features/evals/api/routes.ts";
import { routes as gossipRoutes } from "./features/gossip/api/routes.ts";
import { routes as governanceRoutes } from "./features/governance/api/routes.ts";
import { routes as hubRoutes } from "./features/hub/api/routes.ts";
import { routes as inferenceRoutes } from "./features/inference/api/routes.ts";
import { routes as mcpRoutes } from "./features/mcp/api/routes.ts";
import { mcpEndpoint } from "./features/mcp/api/endpoint.ts";
import { routes as modelRoutes } from "./features/model/api/routes.ts";
import { routes as networkRoutes } from "./features/network/api/routes.ts";
import { routes as onboardingRoutes } from "./features/onboarding/api/routes.ts";
import { routes as reachRoutes } from "./features/reach/api/routes.ts";
import { routes as qualityRoutes } from "./features/quality/api/routes.ts";
import { routes as ragRoutes } from "./features/rag/api/routes.ts";
import { routes as simulatorRoutes } from "./features/simulator/api/routes.ts";
import { routes as tokenizersRoutes } from "./features/tokenizers/api/routes.ts";
import { routes as trainingRoutes } from "./features/training/api/routes.ts";

/** JSON API. Also hosts the coordinator of the running job, so external workers can join the same port. */
/** Calls that can take long enough for you to leave the page: when one ends, you are told. */
const TASKS: Record<string, [label: string, page: string]> = {
  "POST /api/tokenizer/train": ["Tokenizer training", "/tokenizers"],
  "POST /api/evals/run": ["Evaluation", "/evals"],
  "POST /api/quantize": ["Quantization", "/models"],
  "POST /api/adapter/merge": ["Adapter merge", "/models"],
  "POST /api/perf/micro": ["Benchmark", "/performance"],
};

export const startServer = ({
  port = 3000,
  workspacePath = "data/workspace.json",
  ckptPath = "data/model.ckpt",
  host,
  auth = true,
}: {
  port?: number;
  workspacePath?: string;
  ckptPath?: string;
  /** bind address; default 127.0.0.1 (every node that can reach the port is trusted, so expose it deliberately) */
  host?: string;
  /** false lets anyone call /api without an account (for tests and embedding) */
  auth?: boolean;
} = {}) => {
  const bindHost = host ?? "127.0.0.1",
    c = makeContext({ workspacePath, ckptPath }),
    { st, seed, killWorkers, leaveJob } = c;
  const handlers = [
    annotationsRoutes(c),
    benchRoutes(c),
    bilingualRoutes(c),
    cardsRoutes(c),
    charterRoutes(c),
    chunksRoutes(c),
    datasetsRoutes(c),
    evalsRoutes(c),
    gossipRoutes(c),
    governanceRoutes(c),
    hubRoutes(c),
    inferenceRoutes(c),
    mcpRoutes(c),
    modelRoutes(c),
    networkRoutes(c),
    notificationsRoutes(c),
    onboardingRoutes(c),
    qualityRoutes(c),
    ragRoutes(c),
    reachRoutes(c),
    simulatorRoutes(c),
    tokenizersRoutes(c),
    trainingRoutes(c),
  ];

  const { accounts } = c;
  /** May this request use /api? The worker protocol takes the join key instead. */
  const allowed = (req: Request) => !auth || !!accounts.userOf(req);
  const keyed = (req: Request) => !auth || hasKey(req, accounts.joinKey());

  const api = async (req: Request, path: string, ip?: string): Promise<Response> => {
    const authReply = await accounts.routes(`${req.method} ${path}`, req, ip);
    if (authReply) return authReply;
    // a machine lending itself to a run reads GET /api/job with the join key
    if (!allowed(req) && !(req.method === "GET" && path === "/api/job" && keyed(req))) return json({ error: "sign in first" }, 401);
    const q = new URL(req.url).searchParams,
      body = req.method === "GET" ? null : await req.json().catch(() => ({})),
      key = `${req.method} ${path}`;
    const task = TASKS[key],
      run = async () => {
        for (const h of handlers) {
          const r = await h(key, q, body, req);
          if (r) return r;
        }
        return json({ error: "not found" }, 404);
      };
    if (!task) return run();
    try {
      const r = await run();
      c.notify(r.ok ? "success" : "error", `${task[0]} ${r.ok ? "finished" : "failed"}`, task[1]);
      return r;
    } catch (e) {
      c.notify("error", `${task[0]} failed`, task[1], String((e as Error).message ?? e));
      throw e;
    }
  };

  /** The JSON API called from inside as whoever made `req`: what the MCP tools run on. */
  const callerOf = (req: Request): Caller => ({
    user: accounts.userOf(req)?.name,
    call: async (method, path, body) => {
      const res = await api(
        new Request(new URL(`/api/${path}`, req.url), {
          method,
          headers: { authorization: req.headers.get("authorization") ?? "", ...(body === undefined ? {} : { "content-type": "application/json" }) },
          body: body === undefined || method === "GET" ? undefined : JSON.stringify(body),
        }),
        `/api/${path.split("?")[0]}`,
      );
      const j = await res.json();
      if (j && typeof j === "object" && "error" in j) throw new Error(String(j.error));
      return j;
    },
  });
  c.internal.of = callerOf;

  const websocket = { message: (ws: Bun.ServerWebSocket<undefined>, d: string | Buffer) => st.job?.ws.websocket.message(ws, d) };
  /** The whole HTTP surface. `s` (the listening server) is needed only for the /ws upgrade; hosts like apps/server pass their own. */
  const handle = async (req: Request, s?: Bun.Server<undefined>) => {
    {
      const path = new URL(req.url).pathname;
      if (workerPath(path) && !keyed(req)) return json({ error: "join key required" }, 401);
      if (s && st.job?.ws.upgrade(req, s)) return undefined;
      const r = await st.job?.http(req);
      if (r) return r;
      const sr = await seed(req);
      if (sr) return sr;
      if (path === "/mcp") return mcpEndpoint(req, allowed(req), callerOf);
      if (path.startsWith("/api/")) return api(req, path, s?.requestIP(req)?.address).catch((e) => json({ error: String(e.message ?? e) }, 400));
      return json({ error: "not found" }, 404); // API only: the UI lives in apps/studio
    }
  };
  const server: Bun.Server<undefined> = Bun.serve({ port, hostname: bindHost, websocket, fetch: handle, ...COORDINATOR_LIMITS }); // loopback unless you pass host
  st.server = server;
  return {
    server,
    handle,
    websocket,
    allowed,
    stop: () => {
      killWorkers();
      leaveJob();
      server.stop(true);
    },
  };
};
