import { type } from "arktype";

export const McpServer = type({
  id: "string",
  name: "string",
  enabled: "boolean",
  transport: "'stdio' | 'http' | 'builtin'",
  "command?": "string",
  "args?": "string[]",
  "env?": "Record<string, string>",
  "url?": "string",
  "headers?": "Record<string, string>",
});
export type McpServerT = typeof McpServer.infer;
export const McpServers = type({ servers: McpServer.array() });
export const McpTool = type({ name: "string", "description?": "string", "inputSchema?": "unknown" });
export type McpToolT = typeof McpTool.infer;
export const McpTools = type({ server: "string", name: "string", tools: McpTool.array(), "error?": "string" }).array();
export const McpResult = type({ text: "string", isError: "boolean" });
