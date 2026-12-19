import type { McpResult, McpTool } from "./client.ts";

/** The MCP server that ships with jabuti: answered in process (nothing to start), on unless switched off in Settings. */
export const BUILTIN = { id: "jabuti", name: "jabuti (built in)", transport: "builtin" } as const;

export const builtinTools: McpTool[] = [
  { name: "time", description: "Current date and time.", inputSchema: { type: "object", properties: {} } },
  { name: "whoami", description: "Name, display name and email of the signed-in user you are talking to.", inputSchema: { type: "object", properties: {} } },
];

export const callBuiltin = (tool: string, user?: { name: string; role: string }, displayName?: string, now = new Date()): McpResult => {
  if (tool === "time") return { text: JSON.stringify({ iso: now.toISOString(), local: now.toString(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }), isError: false };
  if (tool !== "whoami") return { text: `no such tool: ${tool}`, isError: true };
  if (!user) return { text: "nobody is signed in", isError: true };
  // accounts hold one name; it is the email when it looks like one
  return { text: JSON.stringify({ name: user.name, displayName: displayName?.trim().slice(0, 64) || null, email: user.name.includes("@") ? user.name : null, role: user.role }), isError: false };
};
