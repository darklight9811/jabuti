import { Panel } from "@/features/settings/ui/panel";
import { hasWebMcp } from "@/features/webmcp/app/register";

/** Whether this browser lets an agent use the studio's WebMCP tools. */
export function WebMcp() {
  const on = hasWebMcp();
  return (
    <Panel
      title="WebMCP"
      note="The studio offers its features as tools to an AI agent built into your browser, such as datasets, training, models, generation, chat, evaluation and annotation. The agent acts through this page, with your server and your data. The same tools are an MCP server at /mcp on your model server, and the chat uses them too."
    >
      <p className="text-sm">
        {on ? (
          <span className="text-primary">Active: the studio's tools are offered while this page is open.</span>
        ) : (
          <span className="text-muted-foreground">Not available in this browser. It needs a browser with WebMCP (Chrome with the feature enabled).</span>
        )}
      </p>
      <p className="text-xs text-muted-foreground">Tools that delete or start long jobs are marked as consequential, so the agent asks you first. API keys are never handled by the tools.</p>
    </Panel>
  );
}
