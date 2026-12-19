import { queryOptions } from "@tanstack/react-query";
import { api } from "@/shared/lib/api";
import { Any, act } from "@/shared/lib/query";
import { annotatorName } from "@/features/settings/io/annotator";
import { McpResult, McpServers, McpTools } from "../domain/schemas";

export const mcpServersQuery = () => queryOptions({ queryKey: ["mcp"], queryFn: () => api(McpServers, "GET", "settings/mcp") });
/** Every enabled server with its tools (or why it could not be reached). Connecting starts stdio servers, so callers enable it only when needed. */
export const mcpToolsQuery = (enabled = true) => queryOptions({ queryKey: ["mcp-tools"], queryFn: () => api(McpTools, "GET", "mcp/tools"), staleTime: 30_000, enabled });
export const saveMcpServers = act(Any, "PUT", "settings/mcp", [["mcp"], ["mcp-tools"]]);
export const callMcpTool = (call: { server: string; tool: string; args: unknown }) => api(McpResult, "POST", "mcp/call", { ...call, displayName: annotatorName() }); // the built-in whoami tool reports it
