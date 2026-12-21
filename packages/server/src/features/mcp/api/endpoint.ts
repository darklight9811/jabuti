import { callStudio, studioTools } from "../app/studio.ts";
import type { Caller } from "../domain/studio-tools.ts";
import { json } from "../../../context.ts";

type Rpc = { jsonrpc?: string; id?: number | string | null; method?: string; params?: any };
const PROTOCOL = "2025-03-26";
const ok = (id: Rpc["id"], result: unknown) => ({ jsonrpc: "2.0", id, result });
const fail = (id: Rpc["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

/** Answer one JSON-RPC message; undefined for a notification, which has no reply. */
const answer = async (m: Rpc, caller: Caller) => {
  if (m.id === undefined) return undefined;
  switch (m.method) {
    case "initialize":
      return ok(m.id, {
        protocolVersion: typeof m.params?.protocolVersion === "string" ? m.params.protocolVersion : PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "jabuti", version: "0" },
        instructions: "The jabuti studio's features as tools: datasets, mixtures, tokenizers, training, models, generation, evaluation, annotation, performance.",
      });
    case "ping":
      return ok(m.id, {});
    case "tools/list":
      return ok(m.id, { tools: studioTools() });
    case "tools/call": {
      if (typeof m.params?.name !== "string") return fail(m.id, -32602, "a tool name is needed");
      const r = await callStudio(m.params.name, m.params.arguments && typeof m.params.arguments === "object" ? m.params.arguments : {}, caller);
      return ok(m.id, { content: [{ type: "text", text: r.text }], isError: r.isError });
    }
    default:
      return fail(m.id, -32601, `no such method: ${m.method}`);
  }
};

/** The studio's tools as a Model Context Protocol server over streamable HTTP, at /mcp: any MCP client can list and call them with the same account it signs in to the API with. Stateless, one JSON reply per POST. */
export const mcpEndpoint = async (req: Request, allowed: boolean, callerOf: (req: Request) => Caller): Promise<Response> => {
  if (!allowed) return json({ error: "sign in first" }, 401);
  if (req.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST" } }); // no server-initiated stream
  const body = await req.json().catch(() => undefined);
  if (body === undefined) return json(fail(null, -32700, "not JSON"), 400);
  const caller = callerOf(req),
    batch = Array.isArray(body);
  const replies = (await Promise.all((batch ? body : [body]).map((m: Rpc) => answer(m, caller)))).filter((r) => r !== undefined);
  if (!replies.length) return new Response(null, { status: 202 }); // only notifications
  return json(batch ? replies : replies[0]);
};
