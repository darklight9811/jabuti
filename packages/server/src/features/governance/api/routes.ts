import { appendFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadWorkspace, openSource } from "../../datasets/index.ts";
import { buildManifest, drift, entryOf, flaggedRuns, redact, scanText, verifyChain, verifyManifest, type Lineage } from "../index.ts";
import { get } from "../../tokenizers/index.ts";
import { json, type Ctx } from "../../../context.ts";

/** HTTP routes of the governance feature; `undefined` means "not mine". */
export const routes =
  (c: Ctx) =>
  async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
    const { workspacePath, root, govDir, policyOf, requestsOf, manifestOf } = c;
    const chainOf = (src: string) => {
      try {
        const rs = readFileSync(join(govDir, "chain", `${src}.jsonl`), "utf8")
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l));
        return { length: rs.length, valid: verifyChain(rs) };
      } catch {
        return { length: 0, valid: true };
      }
    };
    switch (key) {
      case "GET /api/gov": {
        const mdir = join(govDir, "manifests"),
          ms = (() => {
            try {
              return readdirSync(mdir).map((x) => x.slice(0, -5));
            } catch {
              return [];
            }
          })();
        const lineage = (() => {
            try {
              return readdirSync(join(govDir, "lineage")).map((f) => JSON.parse(readFileSync(join(govDir, "lineage", f), "utf8")) as Lineage);
            } catch {
              return [];
            }
          })(),
          requests = await requestsOf();
        return json({ policy: await policyOf(), requests, manifests: ms, flagged: flaggedRuns(lineage, requests) });
      }
      case "PUT /api/gov/policy":
        await Bun.write(join(govDir, "policy.json"), JSON.stringify(body));
        return json({ ok: true });
      case "POST /api/gov/manifest": {
        const cfg = (await loadWorkspace(workspacePath)).sources.find((x) => x.id === body.source);
        if (!cfg) throw new Error("unknown source");
        const { pii: _p, exclude: _e, ...raw } = cfg,
          m = await buildManifest(cfg.id, cfg.license ?? "", cfg.origin ?? "", openSource(raw as typeof cfg).samples(), (await manifestOf(cfg.id)) ?? undefined);
        await Bun.write(join(govDir, "manifests", `${cfg.id}.json`), JSON.stringify(m));
        mkdirSync(join(govDir, "chain"), { recursive: true });
        appendFileSync(join(govDir, "chain", `${cfg.id}.jsonl`), JSON.stringify({ ...m, entries: undefined }) + "\n"); // the chain keeps every record (without the entries)
        return json({ entries: m.entries.length, root: m.root });
      }
      case "GET /api/gov/manifest": {
        const src = q.get("source")!,
          m = await manifestOf(src),
          cfg = (await loadWorkspace(workspacePath)).sources.find((x) => x.id === src);
        if (!m || !cfg) return json({ error: "no manifest: build one first" }, 404);
        const { pii: _p, exclude: _e, ...raw } = cfg,
          now: ReturnType<typeof entryOf>[] = [],
          pii: Record<string, number> = {};
        for await (const smp of openSource(raw as typeof cfg).samples()) {
          now.push(entryOf(smp.id, smp.raw as string));
          if (typeof smp.raw === "string") pii[smp.id] = scanText(smp.raw).length;
        }
        return json({
          valid: verifyManifest(m),
          chain: chainOf(src),
          at: m.at,
          license: m.license,
          origin: m.origin,
          root: m.root,
          drift: drift(m, now),
          entries: m.entries.slice(0, 200).map((e) => ({ ...e, pii: pii[e.id] ?? 0 })),
          total: m.entries.length,
        });
      }
      case "POST /api/gov/scan": {
        const f = scanText(body.text);
        return json({ findings: f, redacted: redact(body.text, f) });
      }
      case "POST /api/gov/request": {
        const rs = await requestsOf();
        rs.push({ id: crypto.randomUUID().slice(0, 8), source: body.source, hash: body.hash, sampleId: body.sampleId, reason: body.reason ?? "", status: "pending", at: Date.now() });
        await Bun.write(join(govDir, "requests.json"), JSON.stringify(rs));
        return json({ ok: true });
      }
      case "POST /api/gov/request/approve": {
        const rs = await requestsOf(),
          r = rs.find((x) => x.id === body.id);
        if (!r) throw new Error("no such request");
        r.status = "approved";
        r.approvedAt = Date.now();
        await Bun.write(join(govDir, "requests.json"), JSON.stringify(rs));
        return json({ ok: true });
      }
    }
  };
