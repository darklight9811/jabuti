import { type } from "arktype";
import { api } from "./api";

export const McpServer = type({
  id: "string", name: "string", enabled: "boolean", transport: "'stdio' | 'http'",
  "command?": "string", "args?": "string[]", "env?": "Record<string, string>", "url?": "string", "headers?": "Record<string, string>",
});
export type McpServerT = typeof McpServer.infer;
export const McpServers = type({ servers: McpServer.array() });
export const mcpServersQuery = () => ({ queryKey: ["mcp"], queryFn: () => api(McpServers, "GET", "settings/mcp") });

export const McpTool = type({ name: "string", "description?": "string", "inputSchema?": "unknown" });
export type McpToolT = typeof McpTool.infer;
export const McpTools = type({ server: "string", name: "string", tools: McpTool.array(), "error?": "string" }).array();
/** Every enabled server with its tools (or why it could not be reached). */
export const mcpToolsQuery = () => ({ queryKey: ["mcp-tools"], queryFn: () => api(McpTools, "GET", "mcp/tools"), staleTime: 30_000 });
export const McpResult = type({ text: "string", isError: "boolean" });
