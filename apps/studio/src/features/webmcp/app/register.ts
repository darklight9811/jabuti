import { queryClient } from "@/shared/lib/query";
import type { Json } from "@/features/webmcp/domain/types";
import { out } from "@/features/webmcp/helpers/format";
import { TOOLS } from "@/features/webmcp/app/tools";
import { authHeaders, getServerUrl } from "@/shared/lib/server-url";

/* eslint-disable @typescript-eslint/no-explicit-any */
const modelContext = () => (document as any).modelContext ?? (navigator as any).modelContext;
export const hasWebMcp = () => typeof document !== "undefined" && !!modelContext()?.registerTool;

interface McpTool {
  name: string;
  description?: string;
  inputSchema?: unknown;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}
/** One JSON-RPC call to the model server's MCP endpoint, as the signed-in account. */
const rpc = async (method: string, params?: object): Promise<any> => {
  const res = await fetch(`${getServerUrl()}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
    j = await res.json();
  if (j.error) throw new Error(String(j.error.message ?? j.error));
  return j.result;
};

/**
 * Offer the studio to the browser's agent: the tools of the model server's MCP endpoint, bridged as they are, and the few that only a browser can do (show a page, local settings, chat).
 * Call the returned function to take them back.
 */
export const registerWebMcp = (navigate: (to: string) => void) => {
  const mc = modelContext();
  if (!mc?.registerTool) return () => {};
  const ctl = new AbortController(),
    reg = (tool: object) => mc.registerTool(tool, { signal: ctl.signal });
  const own = TOOLS.map((t) =>
    reg({
      name: t.name,
      description: t.description,
      inputSchema: { type: "object", properties: t.props ?? {}, required: t.required ?? [] },
      annotations: { readOnlyHint: !!t.read, consequentialHint: !!t.risky },
      execute: async (input: Json = {}) => {
        for (const k of t.required ?? []) if (input[k] == null || input[k] === "") throw new Error(`missing "${k}"`); // the browser does not check the schema
        const r = await t.run(input, navigate);
        if (!t.read) void queryClient.invalidateQueries();
        return out(r ?? "done");
      },
    }),
  );
  const bridged = rpc("tools/list").then(({ tools }: { tools: McpTool[] }) =>
    Promise.allSettled(
      tools
        .filter((t) => !TOOLS.some((x) => x.name === t.name))
        .map((t) =>
          reg({
            name: t.name,
            description: t.description ?? t.name,
            inputSchema: t.inputSchema ?? { type: "object", properties: {} },
            annotations: { readOnlyHint: !!t.annotations?.readOnlyHint, consequentialHint: !!t.annotations?.destructiveHint },
            execute: async (input: Json = {}) => {
              const r = await rpc("tools/call", { name: t.name, arguments: input }),
                text = (r.content ?? []).map((c: any) => c.text ?? "").join("\n");
              if (!t.annotations?.readOnlyHint) void queryClient.invalidateQueries(); // pages show what the agent changed
              if (r.isError) throw new Error(text);
              return text;
            },
          }),
        ),
    ),
  );
  mc.waitForToolsUntil?.(Promise.allSettled([...own, bridged]));
  bridged.catch(() => {}); // not signed in, or the server is away: only the browser's own tools are offered
  return () => ctl.abort();
};
