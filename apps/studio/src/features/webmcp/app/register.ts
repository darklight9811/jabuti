import { queryClient } from "@/shared/lib/query";
import { type Json, s } from "@/features/webmcp/domain/types";
import { out } from "@/features/webmcp/helpers/format";
import { TOOLS } from "@/features/webmcp/app/tools";

/* eslint-disable @typescript-eslint/no-explicit-any */
const modelContext = () => (document as any).modelContext ?? (navigator as any).modelContext;
export const hasWebMcp = () => typeof document !== "undefined" && !!modelContext()?.registerTool;

/** Offer every tool to the browser's agent; call the returned function to take them back. */
export const registerWebMcp = (navigate: (to: string) => void) => {
  const mc = modelContext();
  if (!mc?.registerTool) return () => {};
  const ctl = new AbortController();
  const done = Promise.allSettled(
    TOOLS.map((t) =>
      mc.registerTool(
        {
          name: t.name,
          description: t.description,
          inputSchema: { type: "object", properties: t.props ?? {}, required: t.required ?? [] },
          annotations: { readOnlyHint: !!t.read, consequentialHint: !!t.risky },
          execute: async (input: Json = {}) => {
            for (const k of t.required ?? []) if (input[k] == null || input[k] === "") throw new Error(`missing "${k}"`); // the browser does not check the schema
            const r = await t.run(input, navigate);
            if (!t.read) void queryClient.invalidateQueries(); // pages show what the agent changed
            return out(r ?? "done");
          },
        },
        { signal: ctl.signal },
      ),
    ),
  );
  mc.waitForToolsUntil?.(done);
  return () => ctl.abort();
};
