import { type McpServer } from "../io/client.ts";
import { BUILTIN, STUDIO, builtinTools, callBuiltin, searchWeb } from "../io/builtin.ts";
import { callStudio, studioTools } from "../app/studio.ts";
import { get, list } from "../../tokenizers/index.ts";
import { json, type Ctx } from "../../../context.ts";

/** HTTP routes of the mcp feature; `undefined` means "not mine". */
export const routes =
  (c: Ctx) =>
  async (key: string, q: URLSearchParams, body: any, req: Request): Promise<Response | undefined> => {
    const { kv, pool, mcpServers, masked, keepSecrets, accounts } = c,
      builtinOn = () => kv().get("mcp.builtin") !== "off",
      studioOn = () => kv().get("mcp.studio") !== "off";
    switch (key) {
      case "GET /api/settings/mcp":
        return json({ servers: [{ ...BUILTIN, enabled: builtinOn() }, { ...STUDIO, enabled: studioOn() }, ...mcpServers().map((m) => ({ ...m, env: masked(m.env), headers: masked(m.headers) }))] });
      case "PUT /api/settings/mcp": {
        // the whole list at once; stdio servers are commands this machine will run
        // the built-in one only has its switch; a list without it leaves the switch as it was
        const sent: any[] = Array.isArray(body.servers) ? body.servers : [],
          own = sent.find((x) => x.id === BUILTIN.id && x.transport === BUILTIN.transport),
          studio = sent.find((x) => x.id === STUDIO.id && x.transport === STUDIO.transport);
        const was = mcpServers(),
          list = sent
            .filter((x) => x !== own && x !== studio)
            .map((x: any): McpServer => {
              const id = String(x.id ?? "").trim(),
                old = was.find((w) => w.id === id),
                transport = x.transport === "http" ? "http" : "stdio";
              if (!/^[\w-]{1,40}$/.test(id)) throw new Error("a server id is letters, digits, - and _");
              if (id === BUILTIN.id || id === STUDIO.id) throw new Error(`${id} is a built-in server's id`);
              if (transport === "stdio" && !String(x.command ?? "").trim()) throw new Error(`${id}: a command is needed`);
              if (transport === "http" && !/^https?:\/\//.test(String(x.url ?? ""))) throw new Error(`${id}: the url must start with http:// or https://`);
              return {
                id,
                name: String(x.name ?? "").trim() || id,
                enabled: x.enabled !== false,
                transport,
                ...(transport === "stdio"
                  ? { command: String(x.command).trim(), args: (x.args ?? []).map(String), env: keepSecrets(x.env, old?.env) }
                  : { url: String(x.url).trim(), headers: keepSecrets(x.headers, old?.headers) }),
              };
            });
        if (new Set(list.map((m: McpServer) => m.id)).size !== list.length) throw new Error("server ids must be different");
        kv().set("mcp.servers", JSON.stringify(list));
        if (own) kv().set("mcp.builtin", own.enabled === false ? "off" : "on");
        if (studio) kv().set("mcp.studio", studio.enabled === false ? "off" : "on");
        pool.keep(list.map((m: McpServer) => m.id));
        return json({ ok: true });
      }
      case "GET /api/mcp/tools":
        return json([
          ...(builtinOn() ? [{ server: BUILTIN.id, name: BUILTIN.name, tools: builtinTools }] : []),
          ...(studioOn() ? [{ server: STUDIO.id, name: STUDIO.name, tools: studioTools({ agent: true }) }] : []),
          ...(await Promise.all(
            mcpServers()
              .filter((m) => m.enabled)
              .map(async (m) => {
                try {
                  return { server: m.id, name: m.name, tools: await pool.get(m).tools() };
                } catch (e) {
                  return { server: m.id, name: m.name, tools: [], error: (e as Error).message };
                }
              }),
          )),
        ]);
      case "POST /api/mcp/call": {
        if (body.server === STUDIO.id && studioOn())
          return json(await callStudio(String(body.tool), body.args && typeof body.args === "object" ? body.args : {}, c.internal.of!(req), { agent: true }));
        if (body.server === BUILTIN.id && builtinOn())
          return json(body.tool === "search" ? await searchWeb(String(body.args?.query ?? "")) : callBuiltin(String(body.tool), accounts.userOf(req), String(body.displayName ?? "")));
        const m = mcpServers().find((x) => x.id === body.server && x.enabled);
        if (!m) throw new Error("unknown or disabled MCP server");
        return json(await pool.get(m).call(String(body.tool), body.args && typeof body.args === "object" ? body.args : {}));
      }
    }
  };
