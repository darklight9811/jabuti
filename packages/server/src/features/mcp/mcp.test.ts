import { searchWeb } from "./io/builtin.ts";
import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpClient, mcpPool } from "./io/client.ts";
import { startServer } from "../../server.ts";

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

test("the built-in server is on by default, knows the signed-in user, and can be switched off", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mcp-builtin-")),
    s = startServer({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  let token = "";
  const call = (m: string, p: string, b?: unknown) =>
    fetch(`http://localhost:${s.server.port}/api/${p}`, { method: m, body: b ? JSON.stringify(b) : undefined, headers: { "content-type": "application/json", authorization: `Bearer ${token}` } }).then(
      (r) => r.json(),
    ) as Promise<any>;
  token = (await call("POST", "auth/register", { name: "ana@example.com", password: "password123" })).token;
  expect((await call("GET", "mcp/tools"))[0].tools.map((t: any) => t.name)).toEqual(["time", "whoami", "search"]);
  expect(JSON.parse((await call("POST", "mcp/call", { server: "jabuti", tool: "whoami", displayName: "Ana" })).text)).toEqual({
    name: "ana@example.com",
    displayName: "Ana",
    email: "ana@example.com",
    role: "owner",
  });
  expect(Date.parse(JSON.parse((await call("POST", "mcp/call", { server: "jabuti", tool: "time" })).text).iso)).toBeGreaterThan(0);
  const [own, studio] = (await call("GET", "settings/mcp")).servers;
  expect(studio.id).toBe("studio");
  await call("PUT", "settings/mcp", {
    servers: [
      { ...own, enabled: false },
      { ...studio, enabled: false },
    ],
  });
  expect((await call("GET", "settings/mcp")).servers).toEqual([
    { ...own, enabled: false },
    { ...studio, enabled: false },
  ]);
  expect(await call("GET", "mcp/tools")).toEqual([]);
  expect((await call("POST", "mcp/call", { server: "jabuti", tool: "time" })).error).toContain("disabled");
  s.stop();
});

test("web search: the first results, without adverts, and an error when there are none", async () => {
  const hit = (href: string, title: string) => `<a class="result__a" href="${href}">${title}</a> <a class="result__snippet" href="x">A <b>short</b> snippet &amp; more</a>`;
  const page = hit("//duckduckgo.com/y.js?ad=1", "Advert") + hit("//duckduckgo.com/l/?uddg=https%3A%2F%2Fa.org%2Fx&amp;rut=1", "Paris");
  expect(await searchWeb("capital of france", async () => new Response(page))).toEqual({ text: "1. Paris\nA short snippet & more\nhttps://a.org/x", isError: false });
  expect((await searchWeb("x", async () => new Response("<html>"))).isError).toBe(true);
});

test("the studio's tools are an MCP server at /mcp, bridged to the chat without the risky ones", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mcp-studio-")),
    s = startServer({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") }),
    url = `http://localhost:${s.server.port}`;
  const reg = await fetch(`${url}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "ana@example.com", password: "password123" }),
  }).then((r) => r.json() as Promise<any>);
  const headers = { "content-type": "application/json", authorization: `Bearer ${reg.token}` },
    rpc = (method: string, params?: object) => fetch(`${url}/mcp`, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((r) => r.json() as Promise<any>);
  expect((await fetch(`${url}/mcp`, { method: "POST", body: "{}" })).status).toBe(401);
  expect((await rpc("initialize", { protocolVersion: "2025-03-26" })).result.capabilities.tools).toBeDefined();
  const tools = (await rpc("tools/list")).result.tools;
  expect(tools.find((t: any) => t.name === "delete_source").annotations.destructiveHint).toBe(true);
  expect(tools.find((t: any) => t.name === "list_models").annotations.readOnlyHint).toBe(true);
  // a tool runs the same JSON API as the pages
  await rpc("tools/call", { name: "create_text_dataset", arguments: { name: "poem", text: "abc\n\ndef" } });
  expect((await rpc("tools/call", { name: "list_datasets", arguments: {} })).result.content[0].text).toContain("poem");
  expect((await rpc("tools/call", { name: "create_text_dataset", arguments: {} })).result.isError).toBe(true); // missing arguments
  expect((await rpc("tools/call", { name: "nope" })).result.isError).toBe(true);
  expect((await rpc("nope")).error.code).toBe(-32601);
  // the chat gets the same tools, minus what deletes or starts long jobs
  const chat = (await fetch(`${url}/api/mcp/tools`, { headers }).then((r) => r.json())) as any[],
    names = chat.find((x) => x.server === "studio").tools.map((t: any) => t.name);
  expect(names).toContain("list_datasets");
  expect(names).not.toContain("delete_source");
  const ask = (tool: string) => fetch(`${url}/api/mcp/call`, { method: "POST", headers, body: JSON.stringify({ server: "studio", tool, args: {} }) }).then((r) => r.json() as Promise<any>);
  expect((await ask("list_datasets")).text).toContain("poem");
  expect((await ask("stop_training")).isError).toBe(true);
  s.stop();
});
