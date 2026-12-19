// Does the built executable work? Start it in an empty folder, load the studio, train with a worker process and ask for text.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const exe = resolve(process.argv[2] ?? "dist/jabuti"),
  cwd = mkdtempSync(join(tmpdir(), "jabuti-smoke-"));
const app = Bun.spawn([exe], { cwd, env: { ...process.env, PORT: "3910", STUDIO_PORT: "3911", JABUTI_STATS_URL: "" }, stdout: "inherit", stderr: "inherit" });
let token = "";
const api = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`http://127.0.0.1:3910/api/${path}`, {
    method,
    body: body ? JSON.stringify(body) : undefined,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return (await res.json()) as any;
};
const until = async (what: string, ok: () => Promise<boolean>) => {
  for (let i = 0; i < 300; i++, await Bun.sleep(200)) if (await ok().catch(() => false)) return;
  throw new Error(`timed out: ${what}`);
};
try {
  await until("the server starts", async () => (await fetch("http://127.0.0.1:3910/health")).ok);
  const page = await (await fetch("http://127.0.0.1:3911/")).text();
  const script = /\/assets\/[\w.-]+\.js/.exec(page)?.[0];
  if (!script || !(await fetch(`http://127.0.0.1:3911${script}`)).ok) throw new Error("the studio or its scripts do not load");
  const cors = await fetch("http://127.0.0.1:3910/health", { headers: { origin: "http://localhost:3911" } });
  if (cors.headers.get("access-control-allow-origin") !== "http://localhost:3911") throw new Error("the server does not let its own studio call it");
  token = (await api("POST", "auth/register", { name: "smoke", password: "smoke-test-only" })).token;
  await api("PUT", "workspace", {
    sources: [{ id: "t", kind: "inline", modality: "text", text: "abcabcabc ".repeat(40) }],
    mixtures: [{ id: "m", entries: [{ source: "t", weight: 1, tokenizer: "text/bytes" }] }],
  });
  await api("POST", "train", { mixture: "m", steps: 8, strategy: "sync", workers: 1, batch: 2, ctx: 8, dim: 16, heads: 2, layers: 1, lr: 0.003 });
  await until("a worker process finishes the run", async () => (await api("GET", "job")).done).catch(async (e) => {
    console.log(JSON.stringify(await api("GET", "job")).slice(0, 600), JSON.stringify(await api("GET", "notifications")).slice(0, 1200));
    throw e;
  });
  await api("POST", "generate", { prompt: "abc", n: 5 });
  console.log("smoke: ok");
} finally {
  app.kill();
}
