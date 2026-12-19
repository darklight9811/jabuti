import { isComplete, readManifest, size } from "../domain/manifest.ts";
import type { ChunkStore } from "./store.ts";

/** Seeder routes: any node with this mounted serves what it holds. Mount in Bun.serve's fetch; returns undefined for other paths. */
export const chunkRoutes =
  (store: ChunkStore) =>
  async (req: Request): Promise<Response | undefined> => {
    const { pathname } = new URL(req.url);
    const hash = (re: RegExp) => pathname.match(re)?.[1];
    let h: string | undefined;
    if (req.method === "GET" && (h = hash(/^\/chunks\/([0-9a-f]{64})$/))) {
      const b = await store.get(h);
      return b ? new Response(b as unknown as BodyInit) : new Response("no such chunk", { status: 404 });
    }
    if (req.method === "POST" && pathname === "/chunks/have") {
      const { hashes } = (await req.json()) as { hashes: string[] };
      return Response.json({ have: (await Promise.all(hashes.map(async (x) => ((await store.has(x)) ? x : null)))).filter(Boolean) });
    }
    if (req.method === "GET" && (h = hash(/^\/refs\/([0-9a-f]{64})$/))) {
      const b = await store.get(h);
      return b ? new Response(b as unknown as BodyInit) : new Response("no such ref", { status: 404 });
    }
    if (req.method === "GET" && (h = hash(/^\/refs\/([0-9a-f]{64})\/status$/))) {
      const m = await readManifest(store, h);
      return Response.json({ known: !!m, complete: m ? await isComplete(store, m) : false, size: m ? size(m) : 0 });
    }
  };
