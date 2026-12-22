import { buildFor } from "./pages.ts";
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { report, summarize } from "@jabuti/server/src/features/telemetry/index.ts";
import { startServer } from "@jabuti/server/src/server.ts";
import { callerOf, makeLeaderboard } from "./index.ts";

const finished = {
  job: {
    model: { vocab: 256, ctx: 128, dim: 64, heads: 4, layers: 2 },
    seed: 1,
    lr: 0.003,
    steps: 3,
    batch: 8,
    sources: [
      { id: "maria-diary", kind: "folder", modality: "text", path: "/home/maria" },
      { id: "s", kind: "huggingface", modality: "text", dataset: "roneneldan/TinyStories", config: "default", split: "train", column: "text" },
      { id: "c", kind: "folder", modality: "text", path: "/x", origin: "huggingface:org/wiki (default/train, column text)" },
    ],
    mixture: {
      id: "my-secret-mix",
      entries: [
        { source: "maria-diary", weight: 1 },
        { source: "s", weight: 1 },
        { source: "c", weight: 1 },
      ],
    },
    tokenizers: [{ id: "bpe-maria", kind: "bpe", dir: "/home/maria" }],
  },
  history: [5, 4, 3].map((loss, step) => ({ step: step + 1, loss, at: 1000 * (step + 1) })),
  step: 3,
  startedAt: 0,
  workers: new Map([
    ["w1", 0],
    ["w2", 0],
    ["w3", 0],
  ]),
} as unknown as Parameters<typeof summarize>[0];
const stats = summarize(finished, { tokenizer: "bpe-maria", strategy: "sync", resumed: false, local: 1 })!;
const post = (body: unknown) => new Request("http://x/runs", { method: "POST", body: JSON.stringify(body) });

test("a run carries no user-chosen names", () => {
  expect(stats.tokenizer).toBe("bpe");
  expect(stats.helpers).toBe(2); // three joined, the host started one
  expect(JSON.stringify(stats)).not.toMatch(/maria|secret/);
  expect(stats.finalLoss).toBe(3);
  expect(stats.datasets).toEqual(["org/wiki", "roneneldan/TinyStories"]); // streamed and copied ones are named, private data is not
  expect(stats.otherData).toBe(true);
});

test("what the model server sends is accepted and shown", async () => {
  const handle = makeLeaderboard(":memory:");
  const server = Bun.serve({ port: 0, fetch: (r) => handle(r) });
  try {
    expect(await report(false, stats, server.url.href)).toBe(false);
    expect(await report(true, stats, server.url.href)).toBe(true);
  } finally {
    server.stop(true);
  }
  const html = await (await handle(new Request("http://x/data?tokenizer=bpe"))).text();
  expect(html).toContain("Shared runs");
  expect(html).toContain("3.000");
  expect(await (await handle(new Request("http://x/data?tokenizer=bpe&start=tuned"))).text()).toContain("No runs here yet");
  expect(await (await handle(new Request("http://x/data?tokenizer=bpe&dataset=org%2Fwiki"))).text()).toContain("huggingface.co/datasets/org/wiki");
  expect(await (await handle(new Request("http://x/data?dataset=%3Cscript%3E"))).text()).not.toContain("<script");
});

test("junk is refused, extra fields are dropped, and one address is limited", async () => {
  const handle = makeLeaderboard(":memory:", 3);
  expect((await handle(post({ ...stats, backend: "<script>" }))).status).toBe(400);
  expect((await handle(post({ ...stats, datasets: ["<b>"] }))).status).toBe(400);
  expect((await handle(post({ ...stats, name: "maria" }))).status).toBe(201);
  expect((await handle(post(stats))).status).toBe(429);
});

test("end to end: a finished run reaches the page only once the owner opted in", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-stats-")),
    was = process.env.JABUTI_STATS_URL;
  const received: unknown[] = [],
    handle = makeLeaderboard(":memory:");
  const board = Bun.serve({
    port: 0,
    fetch: async (r) => {
      received.push(await r.clone().json());
      return handle(r);
    },
  });
  process.env.JABUTI_STATS_URL = board.url.href;
  const s = startServer({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  let token = "";
  const call = async (method: string, path: string, body?: unknown) =>
    (
      await fetch(`http://localhost:${s.server.port}/api/${path}`, {
        method,
        body: body ? JSON.stringify(body) : undefined,
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      })
    ).json() as Promise<any>;
  const run = async () => {
    await call("POST", "train", { mixture: "m", steps: 3, strategy: "sync", workers: 1, batch: 2, ctx: 8, dim: 16, heads: 2, layers: 1, lr: 0.003 });
    for (let i = 0; i < 200 && !(await call("GET", "job")).done; i++) await Bun.sleep(100);
    expect((await call("GET", "job")).done).toBe(true);
    await Bun.sleep(1000); // the run is saved and reported after its last step
  };
  try {
    token = (await call("POST", "auth/register", { name: "ada", password: "correct horse" })).token;
    await call("PUT", "workspace", {
      sources: [{ id: "c", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) }],
      mixtures: [{ id: "m", entries: [{ source: "c", weight: 1, tokenizer: "text/bytes" }] }],
    });
    expect(await call("GET", "auth/share-stats")).toEqual({ share: false });
    await run();
    expect(received).toHaveLength(0);
    expect(await call("POST", "auth/share-stats", { shareStats: true })).toEqual({ share: true });
    await run();
    expect(received).toHaveLength(1);
    expect(await (await handle(new Request("http://x/"))).text()).toContain('class="place"');
  } finally {
    s.stop();
    board.stop(true);
    if (was === undefined) delete process.env.JABUTI_STATS_URL;
    else process.env.JABUTI_STATS_URL = was;
  }
}, 60_000);

test("registering with the box ticked opts in", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-stats-")),
    s = startServer({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const base = `http://localhost:${s.server.port}/api/auth`;
  try {
    const { token } = (await (
      await fetch(`${base}/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "ada", password: "correct horse", shareStats: true }) })
    ).json()) as { token: string };
    expect(await (await fetch(`${base}/share-stats`, { headers: { authorization: `Bearer ${token}` } })).json()).toEqual({ share: true });
    expect((await fetch(`${base}/share-stats`)).status).toBe(403);
  } finally {
    s.stop();
  }
});

test("behind a proxy the caller is the address it appended, not what the client claims", () => {
  const req = new Request("http://x/", { headers: { "x-forwarded-for": "1.1.1.1, 2.2.2.2" } });
  expect(callerOf(req, "10.0.0.1", true)).toBe("2.2.2.2");
  expect(callerOf(req, "10.0.0.1", false)).toBe("10.0.0.1");
  expect(callerOf(new Request("http://x/"), "10.0.0.1", true)).toBe("10.0.0.1");
});

test("the landing page stands empty, shares recipes, and only allows its own script", async () => {
  const handle = makeLeaderboard(":memory:"),
    view = () => handle(new Request("http://x/"));
  expect(await (await view()).text()).toContain("No recipes yet");
  await handle(post(stats));
  const res = await view(),
    html = await res.text(),
    script = html.match(/<script>([\s\S]*?)<\/script>/)![1]!;
  expect(html).toContain('class="place"');
  expect(html).toContain("extra workers lent");
  expect(html).not.toMatch(/🥇|podium is|leaderboard/i);
  expect(html).toContain("Best settings so far");
  expect(res.headers.get("content-security-policy")).toContain(new Bun.CryptoHasher("sha256").update(script).digest("base64"));
  expect(() => new Function(script)).not.toThrow(); // it is written as a string, so nothing else checks its syntax
});

test("the landing page's 3D scene and three.js come from this server", async () => {
  const handle = makeLeaderboard(":memory:");
  for (const file of ["scene.js", "three.js", "three.core.js"]) {
    const res = await handle(new Request(`http://x/${file}`));
    expect(res.headers.get("content-type")).toStartWith("text/javascript");
    const code = await res.text();
    expect(() => new Bun.Transpiler({ loader: "js" }).scan(code)).not.toThrow();
  }
  // the core file is asked for by the name the module imports it with
  expect(await (await handle(new Request("http://x/three.js"))).text()).toContain("./three.core.js");
});

test("GET /datasets lists the most used datasets", async () => {
  const handle = makeLeaderboard(":memory:");
  await handle(post(stats));
  await handle(post({ ...stats, datasets: ["roneneldan/TinyStories"] }));
  expect(await (await handle(new Request("http://x/datasets"))).json()).toEqual([
    { id: "roneneldan/TinyStories", runs: 2 },
    { id: "org/wiki", runs: 1 },
  ]);
});

test("the download button matches the visitor's system", async () => {
  expect(buildFor("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows-x64.exe");
  expect(buildFor("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("darwin-arm64");
  expect(buildFor("Mozilla/5.0 (X11; Linux x86_64)")).toBe("linux-x64");
  expect(buildFor("Mozilla/5.0 (X11; Linux aarch64)")).toBe("linux-arm64");
  expect(buildFor("Mozilla/5.0 (Linux; Android 14)")).toBeUndefined();
  expect(buildFor("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)")).toBeUndefined();
  const html = await (await makeLeaderboard(":memory:")(new Request("http://x/", { headers: { "user-agent": "Windows NT" } }))).text();
  expect(html).toContain('href="https://github.com/darklight9811/jabuti/releases/latest/download/jabuti-windows-x64.exe">Download for Windows</a>');
});

test("the page offers a preview image, served as a PNG", async () => {
  const handle = makeLeaderboard(":memory:");
  const html = await (await handle(new Request("http://x/"))).text();
  expect(html).toContain('<meta property="og:image" content="https://jabuti.yamiassu.com.br/og.png">');
  const png = await handle(new Request("http://x/og.png"));
  expect(png.headers.get("content-type")).toBe("image/png");
  expect((await png.bytes()).slice(1, 4)).toEqual(new TextEncoder().encode("PNG"));
});
