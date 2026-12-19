// The downloadable executable: model server and studio in one file (`bun run build:exe`).
// It also plays the roles that are separate processes: training workers (the CLI) and the code sandbox.
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, sep } from "node:path";

const [cmd, file] = process.argv.slice(2);

if (cmd === "sandbox") new Function(readFileSync(file!, "utf8"))();
else if (cmd) await import("../packages/server/src/cli.ts");
else {
  const port = +(process.env.STUDIO_PORT ?? 3001);
  process.env.JABUTI_ORIGINS ??= `http://localhost:${port},http://127.0.0.1:${port}`; // the server must accept this studio, whatever its port
  const { listen } = await import("../apps/server/src/index.ts");
  // @ts-ignore: built by `vite build`, no types
  const studio = (await import("../apps/studio/dist/server/server.js")).default as { fetch: (req: Request) => Promise<Response> };
  const assets = join(import.meta.dir, "../apps/studio/dist/client"); // embedded with --asset, under the same relative path
  if (!existsSync(assets)) throw new Error("this build has no studio files: build it with `bun run build:exe`");
  listen();
  Bun.serve({
    port,
    hostname: process.env.HOST ?? "127.0.0.1",
    fetch: (req) => {
      const path = join(assets, new URL(req.url).pathname);
      return path.startsWith(assets + sep) && existsSync(path) && statSync(path).isFile() ? new Response(Bun.file(path)) : studio.fetch(req);
    },
  });
  console.log(`\njabuti is running: open http://localhost:${port}\nYour data is kept in ${join(process.cwd(), "data")}. Close this window to stop.`);
}
