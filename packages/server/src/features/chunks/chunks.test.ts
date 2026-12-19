import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addPath, ChunkStore, chunkRoutes, ensureRef, fetchRef, readManifest } from "./index.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "jabuti-chunks-"));
const seeder = (store: ChunkStore, tamper = false) => {
  const h = chunkRoutes(store);
  return Bun.serve({
    port: 0,
    async fetch(req) {
      const r = await h(req);
      if (tamper && r && new URL(req.url).pathname.startsWith("/chunks/") && req.method === "GET") return new Response(new Uint8Array([1, 2, 3]));
      return r ?? new Response("nope", { status: 404 });
    },
  });
};

test("bundle -> ref -> fetched from several seeders, verified, rebuilt byte for byte", async () => {
  const src = tmp(),
    data = new Uint8Array(5000).map((_, i) => (i * 7) % 251);
  await Bun.write(join(src, "a.bin"), data);
  await Bun.write(join(src, "sub", "b.txt"), "olá chunks");
  const seedA = new ChunkStore(tmp()),
    { ref, manifest } = await addPath(seedA, src, "ds", "dataset", 1024);
  expect(manifest.files.find((f) => f.path === "a.bin")!.chunks.length).toBe(5);
  expect((await addPath(seedA, src, "ds", "dataset", 1024)).ref).toBe(ref); // same bytes, same ref

  // seeder B holds only part of it: the leecher must combine both
  const seedB = new ChunkStore(tmp());
  await seedB.put((await seedA.get(ref))!);
  for (const h of manifest.files[0]!.chunks.slice(0, 3)) await seedB.put((await seedA.get(h))!);
  const sa = seeder(seedA),
    sb = seeder(seedB),
    leech = new ChunkStore(tmp()),
    dest = tmp();
  const peers = [`http://localhost:${sa.port}`, `http://localhost:${sb.port}`];
  const { progress } = await fetchRef(leech, ref, peers);
  expect(progress.done).toBe(progress.total);
  await ensureRef(leech, ref, [], dest); // now fully local: needs no peers
  expect(new Uint8Array(readFileSync(join(dest, "a.bin")))).toEqual(data);
  expect(readFileSync(join(dest, "sub", "b.txt"), "utf8")).toBe("olá chunks");
  expect(await readManifest(leech, ref)).toEqual(manifest);
  sa.stop(true);
  sb.stop(true);
});

test("a peer serving corrupt data is rejected; another holder is used; no holder = error", async () => {
  const src = tmp(),
    seed = new ChunkStore(tmp());
  await Bun.write(
    join(src, "x.bin"),
    new Uint8Array(3000).map((_, i) => i % 200),
  );
  const { ref } = await addPath(seed, src, "x", "file", 1000);
  const bad = seeder(seed, true),
    good = seeder(seed),
    leech = new ChunkStore(tmp());
  await fetchRef(leech, ref, [`http://localhost:${bad.port}`, `http://localhost:${good.port}`]);
  expect((await readManifest(leech, ref))!.files[0]!.chunks.every((h) => leech.has(h))).toBe(true);
  await expect(fetchRef(new ChunkStore(tmp()), ref, [`http://localhost:${bad.port}`])).rejects.toThrow();
  await expect(fetchRef(new ChunkStore(tmp()), "0".repeat(64), [`http://localhost:${good.port}`])).rejects.toThrow("manifest");
  bad.stop(true);
  good.stop(true);
});

test("a hostile manifest cannot write outside the destination", async () => {
  const store = new ChunkStore(tmp()),
    h = await store.put(new Uint8Array([1])),
    evil = { name: "e", kind: "file", chunkSize: 1, files: [{ path: "../escape.txt", size: 1, chunks: [h] }] };
  const ref = await store.put(new TextEncoder().encode(JSON.stringify(evil)));
  await expect(ensureRef(store, ref, [], tmp())).rejects.toThrow("unsafe");
});

test("a download interrupted halfway resumes: the second fetch asks only for the chunks still missing", async () => {
  const src = tmp(),
    seed = new ChunkStore(tmp());
  await Bun.write(
    join(src, "big.bin"),
    new Uint8Array(8000).map((_, i) => (i * 13) % 251),
  );
  const { ref, manifest } = await addPath(seed, src, "big", "file", 1000); // 8 chunks
  const total = manifest.files[0]!.chunks.length,
    h = chunkRoutes(seed);
  let served = 0;
  const dying = Bun.serve({
      port: 0,
      async fetch(req) {
        // answers 3 chunk requests, then the connection is cut
        if (new URL(req.url).pathname.startsWith("/chunks/") && req.method === "GET" && ++served > 3) return new Response("gone", { status: 503 });
        return (await h(req)) ?? new Response("nope", { status: 404 });
      },
    }),
    healthy = seeder(seed),
    leech = new ChunkStore(tmp());
  await expect(fetchRef(leech, ref, [`http://localhost:${dying.port}`], { concurrency: 1 })).rejects.toThrow();
  const held = async () => (await Promise.all(manifest.files[0]!.chunks.map((c) => leech.has(c)))).filter(Boolean).length,
    have = await held();
  expect(have).toBe(3); // the verified chunks stayed in the store
  const { progress } = await fetchRef(leech, ref, [`http://localhost:${healthy.port}`]);
  expect(progress.total).toBe(total - have); // only the rest was requested
  expect(await held()).toBe(total);
  dying.stop(true);
  healthy.stop(true);
});
