import { chat, EventType, maxIterations, toolDefinition, type AnyTool, type ModelMessage } from "@tanstack/ai";
import { BaseTextAdapter } from "@tanstack/ai/adapters";
import { createCodeModeTool } from "@tanstack/ai-code-mode";
import { createQuickJSIsolateDriver } from "@tanstack/ai-isolate-quickjs";
import { clean, parseCall } from "../helpers/prompt";
import type { McpToolT } from "@/features/mcp/domain/schemas";

/** One run of the model: `tools` is what has happened this turn (calls and their results), appended to the prompt. */
export type Write = (tools: string) => Promise<string>;
export interface Used {
  server: string;
  tool: string;
  args: object;
  result: string;
  isError: boolean;
}
type Mcp = { server: string; tool: McpToolT };
export type RunTool = (call: { server: string; tool: string; args: unknown }) => Promise<{ text: string; isError: boolean }>;

const CODE = "execute_typescript";
/** The name a tool has inside the sandbox: `external_jabuti_time`. */
const external = ({ server, tool }: Mcp) => `${server}_${tool.name}`.replace(/\W/g, "_");
const argNames = (tool: McpToolT) => Object.keys((tool.inputSchema as { properties?: object } | undefined)?.properties ?? {});

/** Code mode, told to the model in a few lines: the library's own instructions are longer than a small model's whole window. */
export const codeBlock = (tools: Mcp[]) =>
  `### Ferramentas:\n- ${CODE}(typescriptCode): Run TypeScript and give back what it returns. Inside it: ${tools
    .slice(0, 12)
    .map((t) => `await external_${external(t)}(${argNames(t.tool).length ? `{${argNames(t.tool).join(", ")}}` : ""})`)
    .join(", ")}.\nPara usar uma ferramenta escreva <tool>{"name":"${CODE}","arguments":{"typescriptCode":"return 2 + 3"}}</tool>\n\n`;

/** What the model wrote and was told back this turn, in the plain sections it was trained on. */
const history = (messages: ModelMessage[]) =>
  messages
    .map((m) => {
      if (m.role === "tool") return `### Resultado:\n${String(m.content).slice(0, 800)}\n\n### Resposta:\n`;
      return (m.toolCalls ?? []).map((c) => `<tool>{"name":${JSON.stringify(c.function.name)},"arguments":${c.function.arguments || "{}"}}</tool>\n\n`).join("");
    })
    .join("");

/** A jabuti model as a TanStack AI adapter: it only completes text, so a tool call is found in what it wrote. */
class JabutiAdapter extends BaseTextAdapter<string, Record<string, never>, readonly ["text"], any> {
  readonly name = "jabuti";
  private write: Write;
  constructor(write: Write) {
    super({}, "jabuti");
    this.write = write;
  }
  async *chatStream(o: { messages: ModelMessage[]; tools?: { name: string }[] }): AsyncIterable<any> {
    const id = this.generateId(),
      at = () => ({ timestamp: Date.now(), model: this.model }),
      run = { runId: id, threadId: id };
    yield { type: EventType.RUN_STARTED, ...run, ...at() };
    const text = await this.write(history(o.messages)),
      call = o.tools?.length ? parseCall(text) : null;
    if (call) {
      const toolCallId = `${id}-call`;
      yield { type: EventType.TOOL_CALL_START, toolCallId, toolCallName: call.name, toolName: call.name, ...at() };
      yield { type: EventType.TOOL_CALL_ARGS, toolCallId, delta: JSON.stringify(call.args), ...at() };
      yield { type: EventType.TOOL_CALL_END, toolCallId, toolCallName: call.name, toolName: call.name, ...at() };
    } else {
      yield { type: EventType.TEXT_MESSAGE_START, messageId: id, role: "assistant", ...at() };
      yield { type: EventType.TEXT_MESSAGE_CONTENT, messageId: id, delta: text || " ", ...at() };
      yield { type: EventType.TEXT_MESSAGE_END, messageId: id, ...at() };
    }
    yield { type: EventType.RUN_FINISHED, ...run, finishReason: call ? "tool_calls" : "stop", ...at() };
  }
  structuredOutput(): Promise<never> {
    return Promise.reject(new Error("this model cannot produce structured output"));
  }
}

/**
 * One reply: TanStack AI runs the model, runs what it calls and gives the result back, up to three times.
 * With `code`, the model has one tool, a TypeScript sandbox (QuickJS, in this page) whose `external_*` functions are the MCP tools.
 */
export const reply = async ({ user, write, tools, code, runTool }: { user: string; write: Write; tools: Mcp[]; code: boolean; runTool: RunTool }) => {
  const used: Used[] = [];
  const note = (u: Used) => (used.push(u), u);
  const run = async (t: Mcp, args: unknown) => {
    const r = await runTool({ server: t.server, tool: t.tool.name, args }).catch((e: Error) => ({ text: e.message, isError: true }));
    return r;
  };
  const define = (name: string, t: Mcp) => toolDefinition({ name, description: t.tool.description ?? name, inputSchema: (t.tool.inputSchema ?? { type: "object", properties: {} }) as never });
  let offered: AnyTool[];
  if (code && tools.length) {
    const sandbox = createCodeModeTool({
      driver: createQuickJSIsolateDriver(),
      tools: tools.map((t) =>
        define(external(t), t).server(async (args: unknown) => {
          const r = await run(t, args);
          if (r.isError) throw new Error(r.text);
          return r.text;
        }),
      ) as never,
    }) as any;
    const execute = sandbox.execute as (args: { typescriptCode: string }, ctx?: unknown) => Promise<{ success: boolean; result?: unknown; logs?: string[]; error?: { message: string } }>;
    offered = [
      {
        ...sandbox,
        execute: async (args: { typescriptCode: string }, ctx: unknown) => {
          // the sandbox cannot pass "no arguments" to the host (it parses the text "undefined"): a bare call gets an empty object
          const r = await execute({ typescriptCode: args.typescriptCode.replace(/\b(external_\w+)\(\s*\)/g, "$1({})") }, ctx),
            said = r.success ? (typeof r.result === "string" ? r.result : JSON.stringify(r.result ?? null)) : (r.error?.message ?? "failed"),
            out = [...(r.logs ?? []), said].join("\n");
          note({ server: "", tool: CODE, args, result: out, isError: !r.success });
          return out;
        },
        outputSchema: undefined,
      },
    ];
  } else
    offered = tools.map((t) =>
      define(`${t.server}.${t.tool.name}`, t).server(async (args: unknown) => {
        const r = await run(t, args);
        note({ server: t.server, tool: t.tool.name, args: (args ?? {}) as object, result: r.text, isError: r.isError });
        return r.text;
      }),
    ) as AnyTool[];

  let text = "";
  const stream = chat({
    threadId: "jabuti",
    adapter: new JabutiAdapter(write) as never,
    messages: [{ role: "user", content: user || " " }],
    tools: offered as never,
    agentLoopStrategy: maxIterations(4),
  });
  for await (const e of stream as AsyncIterable<any>) {
    if (e.type === EventType.RUN_ERROR) throw new Error(e.message ?? e.error?.message ?? "the model could not answer");
    if (e.type === EventType.TEXT_MESSAGE_START) text = "";
    if (e.type === EventType.TEXT_MESSAGE_CONTENT) text += e.delta;
  }
  return { text: clean(text) ? text : "", used };
};
