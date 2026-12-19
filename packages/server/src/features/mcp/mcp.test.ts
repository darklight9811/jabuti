import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpClient, mcpPool } from "./io/client.ts";

/** A throwaway MCP server over stdio: one tool, "echo". */
const server = () => {
  const f = join(mkdtempSync(join(tmpdir(), "mcp-")), "s.ts");
  writeFileSync(
    f,
    `
    const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
    for await (const line of console) {
      const m = JSON.parse(line);
      if (m.method === "initialize") send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "t", version: "1" } } });
      else if (m.method === "tools/list") send({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "echo", description: "say it back", inputSchema: { type: "object" } }] } });
      else if (m.method === "tools/call") send({ jsonrpc: "2.0", id: m.id, result: m.params.name === "echo" ? { content: [{ type: "text", text: "you said " + m.params.arguments.text }] } : { isError: true, content: [{ type: "text", text: "no such tool" }] } });
    }`,
  );
  return f;
};
const spec = (f: string) => ({ id: "t", name: "t", enabled: true, transport: "stdio" as const, command: process.execPath, args: [f] });

test("stdio MCP client lists and calls tools, and reports a tool error", async () => {
  const c = new McpClient(spec(server()));
  expect((await c.tools()).map((t) => t.name)).toEqual(["echo"]);
  expect(await c.call("echo", { text: "oi" })).toEqual({ text: "you said oi", isError: false });
  expect((await c.call("nope")).isError).toBe(true);
  c.close();
});

test("a server that cannot start fails clearly, and the pool reuses one connection per unchanged config", async () => {
  await expect(new McpClient({ id: "x", name: "x", enabled: true, transport: "stdio", command: "jabuti-no-such-binary" }).tools()).rejects.toThrow();
  const pool = mcpPool(),
    s = spec(server());
  expect(pool.get(s)).toBe(pool.get(s));
  expect(pool.get({ ...s, args: [...s.args, "x"] })).not.toBe(pool.get(s));
  pool.closeAll();
});
