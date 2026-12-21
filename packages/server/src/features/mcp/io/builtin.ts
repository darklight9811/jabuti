import type { McpResult, McpTool } from "./client.ts";

/** The MCP server that ships with jabuti: answered in process (nothing to start), on unless switched off in Settings. */
export const BUILTIN = { id: "jabuti", name: "jabuti (built in)", transport: "builtin" } as const;

/** The studio's own features for the chat (what the studio offers over MCP at /mcp, minus the tools that delete or start long jobs): also in process, on unless switched off. */
export const STUDIO = { id: "studio", name: "jabuti studio (built in)", transport: "builtin" } as const;

export const builtinTools: McpTool[] = [
  { name: "time", description: "Current date and time.", inputSchema: { type: "object", properties: {} } },
  { name: "whoami", description: "Name, display name and email of the signed-in user you are talking to.", inputSchema: { type: "object", properties: {} } },
  { name: "search", description: "Search the web (DuckDuckGo).", inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
];

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#x27": "'", "#39": "'", nbsp: " " };
const plain = (html: string) =>
  html
    .replace(/<[^>]*>/g, "")
    .replace(/&(#?\w+);/g, (all, e: string) => ENTITIES[e] ?? all)
    .trim();

/** The first results of DuckDuckGo's plain HTML page: free, no key. The query leaves this machine. */
export const searchWeb = async (query: string, get: (url: string, init: RequestInit) => Promise<Response> = fetch): Promise<McpResult> => {
  if (!query.trim()) return { text: "say what to search for", isError: true };
  const html = await get(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query.trim().slice(0, 200))}`, { headers: { "user-agent": "jabuti/0.1" }, signal: AbortSignal.timeout(8000) })
    .then((r) => r.text())
    .catch(() => "");
  const hits = [...html.matchAll(/class="result__a" href="([^"]*)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g)]
    .filter((m) => !m[1]!.includes("duckduckgo.com/y.js")) // adverts
    .slice(0, 3)
    .map((m, i) => {
      const to = /[?&]uddg=([^&]+)/.exec(m[1]!)?.[1];
      return `${i + 1}. ${plain(m[2]!).slice(0, 80)}\n${plain(m[3]!).slice(0, 160)}\n${to ? decodeURIComponent(to) : plain(m[1]!)}`;
    });
  return hits.length ? { text: hits.join("\n"), isError: false } : { text: "the search engine gave no results: try other words, or again later", isError: true };
};

export const callBuiltin = (tool: string, user?: { name: string; role: string }, displayName?: string, now = new Date()): McpResult => {
  if (tool === "time") return { text: JSON.stringify({ iso: now.toISOString(), local: now.toString(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }), isError: false };
  if (tool !== "whoami") return { text: `no such tool: ${tool}`, isError: true };
  if (!user) return { text: "nobody is signed in", isError: true };
  // accounts hold one name; it is the email when it looks like one
  return { text: JSON.stringify({ name: user.name, displayName: displayName?.trim().slice(0, 64) || null, email: user.name.includes("@") ? user.name : null, role: user.role }), isError: false };
};
