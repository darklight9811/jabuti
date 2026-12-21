import type { McpResult, McpTool } from "../io/client.ts";
import { asCaller, out, STUDIO_TOOLS, type Caller } from "../domain/studio-tools.ts";

/** The studio's tools as MCP tool descriptions. `agent` leaves out the risky ones (deleting, long jobs, importing from disk): the chat's model does not get those. */
export const studioTools = ({ agent = false } = {}): McpTool[] =>
  STUDIO_TOOLS.filter((t) => !(agent && t.risky)).map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: { type: "object", properties: t.props ?? {}, required: t.required ?? [] },
    annotations: { readOnlyHint: !!t.read, destructiveHint: !!t.risky },
  }));

/** Run one of them as `caller`. A failure is a result with `isError`, as MCP has it, never a throw. */
export const callStudio = async (name: string, args: Record<string, unknown>, caller: Caller, { agent = false } = {}): Promise<McpResult> => {
  const t = STUDIO_TOOLS.find((x) => x.name === name);
  if (!t || (agent && t.risky)) return { text: t ? `${name} is not offered to the chat: it deletes data or starts long jobs` : `no such tool: ${name}`, isError: true };
  for (const k of t.required ?? []) if (args[k] == null || args[k] === "") return { text: `missing "${k}"`, isError: true };
  try {
    return { text: out((await asCaller(caller, async () => t.run(args))) ?? "done"), isError: false };
  } catch (e) {
    return { text: String((e as Error).message ?? e), isError: true };
  }
};
