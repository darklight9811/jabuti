import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { isDatasetId, type RunStats } from "@jabuti/server/src/features/telemetry/index.ts";
import { dataPage, home, SCRIPT } from "./pages.ts";
import { langOf } from "./i18n.ts";
// three.js and the scene are served from here (embedded in the compiled binary), so the page loads nothing from anyone else
// @ts-ignore: a file path, not a module (by folder: the package does not export its core file)
import scene from "./scene.js" with { type: "file" };
// @ts-ignore: a file path, not a module (by folder: the package does not export its core file)
import three from "../node_modules/three/build/three.module.js" with { type: "file" };
// @ts-ignore: a file path, not a module (by folder: the package does not export its core file)
import threeCore from "../node_modules/three/build/three.core.js" with { type: "file" };

// link previews (LinkedIn and the like) only take a raster image
// @ts-ignore: a file path, not a module
import og from "./og.png" with { type: "file" };

const FILES: Record<string, string> = { "GET /scene.js": scene, "GET /three.js": three, "GET /three.core.js": threeCore };
const gzipped = new Map<string, Uint8Array<ArrayBuffer>>(); // three.js is large as text: compressed once, on first ask
const script = async (req: Request, path: string) => {
  const headers: Record<string, string> = { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=3600", vary: "accept-encoding" };
  if (!req.headers.get("accept-encoding")?.includes("gzip")) return new Response(Bun.file(path), { headers });
  if (!gzipped.has(path)) gzipped.set(path, Bun.gzipSync(await Bun.file(path).bytes()));
  return new Response(gzipped.get(path)!, { headers: { ...headers, "content-encoding": "gzip" } });
};

/** The community statistics: takes anonymous finished runs (POST /runs) and shows them on a landing page (GET /) and a data page (GET /data); GET /datasets lists the most used datasets. No accounts, no addresses stored. */

const int =
  (max: number, min = 1) =>
  (v: unknown) =>
    Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const num = (max: number) => (v: unknown) => typeof v === "number" && v >= 0 && v <= max;
const bool = (v: unknown) => typeof v === "boolean";
const oneOf =
  (...l: string[]) =>
  (v: unknown) =>
    l.includes(v as string);
/** Every field and what it may hold. Strings are limited to characters that are safe to print in HTML. */
const FIELDS: Record<keyof RunStats, (v: unknown) => boolean> = {
  tokenizer: oneOf("bytes", "bpe", "other"),
  vocab: int(1e7),
  ctx: int(1e7),
  dim: int(1e5),
  heads: int(1e3),
  layers: int(1e3),
  batch: int(1e5),
  lr: num(10),
  steps: int(1e9),
  workers: int(1e5),
  backend: (v) => typeof v === "string" && /^[a-z0-9-]{1,16}$/.test(v),
  strategy: oneOf("sync", "async"),
  codec: (v) => typeof v === "string" && /^[a-z0-9:.]{1,16}$/.test(v),
  localSteps: int(1e5),
  lora: int(1e5, 0),
  resumed: bool,
  distill: bool,
  dp: bool,
  firstLoss: num(1e3),
  finalLoss: num(1e3),
  minLoss: num(1e3),
  seconds: num(1e9),
  datasets: (v) => Array.isArray(v) && v.length <= 16 && v.every(isDatasetId),
  otherData: bool,
  helpers: int(1e5, 0),
};
/** The run with exactly the known fields, or null. Anything extra a client sends is dropped, not stored. */
export const parseRun = (x: unknown): RunStats | null => {
  if (!x || typeof x !== "object") return null;
  const entries = Object.entries(FIELDS).map(([k, ok]) => [k, (x as Record<string, unknown>)[k], ok] as const);
  return entries.every(([, v, ok]) => ok(v)) ? (Object.fromEntries(entries.map(([k, v]) => [k, v])) as unknown as RunStats) : null;
};

/** Who to count a request against. Behind a proxy (TRUST_PROXY) every socket is the proxy's, so take the address it appended: earlier ones are the client's say-so. */
export const callerOf = (req: Request, socket: string | undefined, proxied = !!process.env.TRUST_PROXY) => (proxied && req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim()) || socket;

// only the landing page's own scripts may run: the inline one by its hash, the scene from this server
const CSP = `default-src 'none'; style-src 'unsafe-inline'; script-src 'self' 'sha256-${new Bun.CryptoHasher("sha256").update(SCRIPT).digest("base64")}'`;

export const makeLeaderboard = (file: string, perHour = 60) => {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file, { create: true });
  db.run("CREATE TABLE IF NOT EXISTS runs (id INTEGER PRIMARY KEY, day TEXT NOT NULL, data TEXT NOT NULL)");
  // ponytail: the limit is in memory (reset by a restart), and nothing proves a run is real (needs signed or reproducible runs)
  const seen = new Map<string, number>();
  let hour = 0;
  return async (req: Request, ip = "local"): Promise<Response> => {
    const url = new URL(req.url),
      route = `${req.method} ${url.pathname}`;
    if (FILES[route]) return script(req, FILES[route]);
    if (route === "GET /og.png") return new Response(Bun.file(og), { headers: { "content-type": "image/png", "cache-control": "public, max-age=3600" } });
    if (route === "POST /runs") {
      const now = Math.floor(Date.now() / 3_600_000);
      if (now !== hour) {
        hour = now;
        seen.clear();
      }
      seen.set(ip, (seen.get(ip) ?? 0) + 1);
      if (seen.get(ip)! > perHour) return Response.json({ error: "too many runs, try later" }, { status: 429 });
      const run = parseRun(await req.json().catch(() => null));
      if (!run) return Response.json({ error: "not a run" }, { status: 400 });
      db.run("INSERT INTO runs (day, data) VALUES (?, ?)", [new Date().toISOString().slice(0, 10), JSON.stringify(run)]); // the day only: an exact time could tie a run to a person
      return Response.json({ ok: true }, { status: 201 });
    }
    // the datasets people train jabuti on, for the studio's import page
    if (route === "GET /datasets") {
      const rows = db.query<{ id: string; runs: number }, []>("SELECT value AS id, COUNT(*) AS runs FROM runs, json_each(data, '$.datasets') GROUP BY value ORDER BY runs DESC, value LIMIT 20").all();
      return Response.json(rows, { headers: { "cache-control": "public, max-age=600" } });
    }
    if (route === "GET /" || route === "GET /data") {
      // ponytail: reads every run on each view; aggregate in SQL or cache the page past ~100k runs
      const runs = db
        .query<{ day: string; data: string }, []>("SELECT day, data FROM runs")
        .all()
        .map((r) => ({ ...(JSON.parse(r.data) as RunStats), day: r.day }));
      const lang = langOf(url.searchParams, req.headers.get("accept-language"));
      return new Response(url.pathname === "/" ? home(runs, lang, url.searchParams, req.headers.get("user-agent") ?? "") : dataPage(runs, url.searchParams, lang), {
        headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": CSP, vary: "accept-language, user-agent" },
      });
    }
    return Response.json({ error: "not found" }, { status: 404 });
  };
};

if (import.meta.main) {
  const handle = makeLeaderboard(process.env.LEADERBOARD_DB ?? "data/leaderboard.db");
  const server = Bun.serve({
    port: +(process.env.PORT ?? 3002),
    hostname: process.env.HOST ?? "127.0.0.1",
    maxRequestBodySize: 4096,
    fetch: (req, s) => handle(req, callerOf(req, s.requestIP(req)?.address)),
  });
  console.log(`jabuti leaderboard on ${server.url}`);
}
