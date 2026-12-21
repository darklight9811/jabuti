/** A small Model Context Protocol client: enough to list a server's tools and call them, over stdio or streamable HTTP. */
export interface McpServer {
  id: string;
  name: string;
  enabled: boolean;
  transport: "stdio" | "http";
  command?: string;
  args?: string[];
  env?: Record<string, string>; // stdio: a process the model server starts
  url?: string;
  headers?: Record<string, string>; // http
}
export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: unknown;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}
export interface McpResult {
  text: string;
  isError: boolean;
}

type Rpc = { id?: number; result?: any; error?: { message: string } };
const PROTOCOL = "2025-03-26";

export class McpClient {
  private next = 1;
  private pending = new Map<number, (m: Rpc) => void>();
  private proc?: Bun.Subprocess<"pipe", "pipe", "ignore">;
  private session?: string;
  private ready?: Promise<void>;
  constructor(private spec: McpServer) {}

  private send(msg: object) {
    const p = this.proc!;
    p.stdin.write(`${JSON.stringify(msg)}\n`);
    p.stdin.flush();
  }
  private async readLoop(p: NonNullable<McpClient["proc"]>) {
    const dec = new TextDecoder();
    let buf = "";
    for await (const chunk of p.stdout) {
      buf += dec.decode(chunk, { stream: true });
      for (let i; (i = buf.indexOf("\n")) >= 0;) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        try {
          const m = JSON.parse(line) as Rpc;
          if (m.id !== undefined) this.pending.get(m.id)?.(m);
        } catch {
          /* a log line, not a message */
        }
      }
    }
    for (const done of this.pending.values()) done({ error: { message: "the MCP server exited" } }); // nobody is left to answer
    this.pending.clear();
    this.ready = undefined;
    this.proc = undefined;
  }

  private async http(msg: { id?: number } & object, timeout: number): Promise<Rpc> {
    const res = await fetch(this.spec.url!, {
      method: "POST",
      signal: AbortSignal.timeout(timeout),
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(this.session ? { "mcp-session-id": this.session } : {}), ...this.spec.headers },
      body: JSON.stringify(msg),
    });
    this.session = res.headers.get("mcp-session-id") ?? this.session;
    if (!res.ok) throw new Error(`MCP server answered ${res.status}`);
    if (msg.id === undefined) return {};
    const body = await res.text();
    if (!(res.headers.get("content-type") ?? "").includes("text/event-stream")) return JSON.parse(body) as Rpc;
    for (const line of body.split("\n")) {
      // server-sent events: the reply is the data line carrying our id
      if (!line.startsWith("data:")) continue;
      try {
        const m = JSON.parse(line.slice(5)) as Rpc;
        if (m.id === msg.id) return m;
      } catch {
        /* keep looking */
      }
    }
    throw new Error("the MCP server sent no reply");
  }

  private async rpc(method: string, params: object = {}, timeout = 30_000): Promise<any> {
    const id = this.next++,
      msg = { jsonrpc: "2.0", id, method, params };
    let m: Rpc;
    if (this.spec.transport === "http") m = await this.http(msg, timeout);
    else {
      m = await new Promise<Rpc>((ok, fail) => {
        const t = setTimeout(() => {
          this.pending.delete(id);
          fail(new Error(`${method} timed out`));
        }, timeout);
        this.pending.set(id, (r) => {
          clearTimeout(t);
          this.pending.delete(id);
          ok(r);
        });
        this.send(msg);
      });
    }
    if (m.error) throw new Error(m.error.message);
    return m.result;
  }

  private connect() {
    return (this.ready ??= (async () => {
      if (this.spec.transport === "stdio") {
        if (!this.spec.command) throw new Error("this MCP server has no command");
        this.proc = Bun.spawn([this.spec.command, ...(this.spec.args ?? [])], { stdin: "pipe", stdout: "pipe", stderr: "ignore", env: { ...process.env, ...this.spec.env } });
        void this.readLoop(this.proc);
      } else if (!this.spec.url) throw new Error("this MCP server has no url");
      await this.rpc("initialize", { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "jabuti", version: "0" } });
      const note = { jsonrpc: "2.0", method: "notifications/initialized" };
      if (this.spec.transport === "http") await this.http(note, 10_000);
      else this.send(note);
    })().catch((e) => {
      this.close();
      throw e;
    }));
  }

  async tools(): Promise<McpTool[]> {
    await this.connect();
    const out: McpTool[] = [];
    let cursor: string | undefined;
    do {
      const r = await this.rpc("tools/list", cursor ? { cursor } : {});
      out.push(...(r.tools ?? []));
      cursor = r.nextCursor;
    } while (cursor);
    return out;
  }
  async call(name: string, args: object = {}): Promise<McpResult> {
    await this.connect();
    const r = await this.rpc("tools/call", { name, arguments: args }, 60_000);
    const text = (r.content ?? []).map((c: any) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n") || (r.structuredContent ? JSON.stringify(r.structuredContent) : "");
    return { text, isError: !!r.isError };
  }
  close() {
    this.ready = undefined;
    try {
      this.proc?.kill();
    } catch {
      /* already gone */
    }
    this.proc = undefined;
    this.session = undefined;
  }
}

/** One live connection per configured server, started on first use and restarted when its settings change. */
export const mcpPool = () => {
  const open = new Map<string, { key: string; client: McpClient }>();
  return {
    get(spec: McpServer) {
      const key = JSON.stringify(spec),
        cur = open.get(spec.id);
      if (cur?.key === key) return cur.client;
      cur?.client.close();
      const client = new McpClient(spec);
      open.set(spec.id, { key, client });
      return client;
    },
    /** Drop connections to servers that are no longer configured. */
    keep(ids: string[]) {
      for (const [id, c] of open)
        if (!ids.includes(id)) {
          c.client.close();
          open.delete(id);
        }
    },
    closeAll() {
      for (const c of open.values()) c.client.close();
      open.clear();
    },
  };
};
