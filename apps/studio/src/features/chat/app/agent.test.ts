import { expect, test } from "bun:test";
import { reply } from "./agent";

const time = { server: "jabuti", tool: { name: "time", description: "Current date and time.", inputSchema: { type: "object", properties: {} } } };
const scripted = (...says: string[]) => {
  const seen: string[] = [];
  return { seen, write: async (tools: string) => (seen.push(tools), says[seen.length - 1] ?? "") };
};
const runTool = async () => ({ text: "12:00", isError: false });

test("a tool call is run, its result goes back to the model, and the answer comes out", async () => {
  const m = scripted('<tool>{"name":"jabuti.time","arguments":{}}</tool>', "It is 12:00.");
  const r = await reply({ user: "time?", write: m.write, tools: [time], code: false, runTool });
  expect(r.text).toBe("It is 12:00.");
  expect(r.used).toEqual([{ server: "jabuti", tool: "time", args: {}, result: "12:00", isError: false }]);
  expect(m.seen[1]).toContain("### Resultado:\n12:00");
});

test("code mode runs the model's TypeScript in the sandbox", async () => {
  const m = scripted('<tool>{"name":"execute_typescript","arguments":{"typescriptCode":"let s = 0; for (let i = 1; i <= 100; i++) s += i; return s"}}</tool>', "5050");
  const r = await reply({ user: "sum", write: m.write, tools: [time], code: true, runTool });
  expect(r.used[0]!.result).toBe("5050");
  expect(m.seen[1]).toContain("### Resultado:\n5050");
}, 30_000);

test("with no tools on, a call is left as the model wrote it", async () => {
  const m = scripted('<tool>{"name":"jabuti.time","arguments":{}}</tool>');
  const r = await reply({ user: "time?", write: m.write, tools: [], code: false, runTool });
  expect(r.used).toEqual([]);
});

test("code mode reaches the MCP tools from inside the sandbox", async () => {
  const m = scripted('<tool>{"name":"execute_typescript","arguments":{"typescriptCode":"const t: string = await external_jabuti_time(); return t"}}</tool>', "ok");
  const r = await reply({ user: "time?", write: m.write, tools: [time], code: true, runTool });
  expect(r.used[0]).toMatchObject({ result: "12:00", isError: false });
}, 30_000);
