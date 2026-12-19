import { addPath, fetchRef, materialize, readManifest, type Kind } from "../index.ts";
import { join } from "node:path";
import { loadWorkspace, saveWorkspace } from "../../datasets/index.ts";
import { joinHeaders } from "../../auth/index.ts";
import { json, type Ctx } from "../../../context.ts";

/** HTTP routes of the chunks feature; `undefined` means "not mine". */
export const routes =
  (c: Ctx) =>
  async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
    const { workspacePath, root, baseDir, jsonOr, store, peersPath, downloads, registry, self, adaptersDir, ckptFile } = c;
    const [method, path] = key.split(" ");
    switch (key) {
      case "GET /api/chunks": {
        const peers = await jsonOr<string[]>(peersPath, []),
          refs = await registry(),
          out = [];
        for (const [ref, m] of Object.entries(refs)) {
          const man = await readManifest(store, ref);
          if (!man) continue;
          const seeders = (
            await Promise.all(
              peers.map(async (p) => {
                try {
                  const s = (await (await fetch(`${p}/refs/${ref}/status`, { headers: joinHeaders(), signal: AbortSignal.timeout(1500) })).json()) as { complete: boolean };
                  return s.complete ? p : null;
                } catch {
                  return null;
                }
              }),
            )
          ).filter(Boolean);
          out.push({ ref, ...m, size: man.files.reduce((n, f) => n + f.size, 0), chunks: new Set(man.files.flatMap((f) => f.chunks)).size, seeders });
        }
        return json({ peers, refs: out, downloads: [...downloads.values()], self: self() });
      }
      case "PUT /api/chunks/peers":
        await Bun.write(peersPath, JSON.stringify((body.peers as string[]).map((p) => p.trim().replace(/\/$/, "")).filter(Boolean)));
        return json({ ok: true });
      case "POST /api/chunks/publish": {
        const w = await loadWorkspace(workspacePath),
          kind = body.kind as Kind,
          name = String(body.name);
        if (!/^[\w.-]+$/.test(name)) throw new Error("name: letters, digits, . _ -");
        const src =
          kind === "base"
            ? ckptFile(`base:${name}`)
            : kind === "adapter"
              ? join(adaptersDir, `${name}.adapter`)
              : (() => {
                  const x = w.sources.find((s) => s.id === name);
                  if (!x || x.kind !== "folder") throw new Error("pick a folder source");
                  return x.path;
                })();
        const file = kind === "base" ? `${name}.ckpt` : kind === "adapter" ? `${name}.adapter` : name,
          { ref } = await addPath(store, src, file, kind);
        await registry(ref, { name, kind });
        return json({ ref });
      }
      case "POST /api/chunks/fetch": {
        const ref = String(body.ref),
          peers = body.peers?.length ? body.peers : await jsonOr<string[]>(peersPath, []),
          d = { ref, status: "running", done: 0, total: 0, bytes: 0, fromPeer: {} as Record<string, number>, error: undefined as string | undefined };
        downloads.set(ref, d);
        (async () => {
          const { manifest } = await fetchRef(store, ref, peers, { onProgress: (p) => Object.assign(d, p) });
          const dest = manifest.kind === "base" ? baseDir : manifest.kind === "adapter" ? adaptersDir : join(root, "datasets", manifest.name);
          await materialize(store, manifest, dest);
          if (manifest.kind === "dataset") {
            const w = await loadWorkspace(workspacePath);
            w.sources = [...w.sources.filter((x) => x.id !== manifest.name), { id: manifest.name, kind: "folder", modality: "text", path: dest }];
            await saveWorkspace(workspacePath, w);
          }
          await registry(ref, { name: manifest.kind === "dataset" ? manifest.name : manifest.files[0]!.path.replace(/\.(ckpt|adapter)$/, ""), kind: manifest.kind });
          d.status = "done";
          c.notify("success", `Download of ${manifest.name} finished`, "/training", `${manifest.kind}, ${d.total} chunk(s)`);
        })().catch((e) => {
          d.status = "error";
          d.error = String(e.message ?? e);
          c.notify("error", "A download failed", "/training", `${ref.slice(0, 16)}…: ${d.error}`);
        });
        return json({ ok: true });
      }
    }
  };
