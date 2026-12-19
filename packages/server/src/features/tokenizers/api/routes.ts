import { dirname, join } from "node:path";
import { loadWorkspace, openSource, saveWorkspace } from "../../datasets/index.ts";
import { langOf } from "../../bilingual/index.ts";
import { imported } from "../../hub/index.ts";
import { refused } from "../../evals/index.ts";
import { BPE, compare, efficiency, ensureTokenizers, get, list, loadBPE, register, unregister } from "../index.ts";
import { json, type Ctx } from "../../../context.ts";

/** Learns and saves the merges off the main thread, so the server keeps answering. */
const trainInWorker = (job: unknown) =>
  new Promise<void>((resolve, reject) => {
    const wk = new Worker(new URL("../io/train-worker.ts", import.meta.url));
    wk.onmessage = (e) => {
      wk.terminate();
      e.data.error ? reject(new Error(e.data.error)) : resolve();
    };
    wk.onerror = (e) => {
      wk.terminate();
      reject(new Error(e.message));
    };
    wk.postMessage(job);
  });

/** HTTP routes of the tokenizers feature; `undefined` means "not mine". */
export const routes =
  (c: Ctx) =>
  async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
    const { workspacePath, ckptPath } = c;
    switch (key) {
      case "POST /api/tokenize": {
        const t = get(body.tokenizer),
          ids = t.encode(body.text);
        const shown = ids.slice(0, 500),
          pieces: string[] = []; // pieces[i] = text token i completed; "" = a partial UTF-8 character that the next token finishes
        let done = "";
        for (let i = 0; i < shown.length; i++) {
          const cur = t.decode(shown.slice(0, i + 1)) as string;
          if (cur.endsWith("\uFFFD") && i < shown.length - 1) pieces.push("");
          else {
            pieces.push(cur.slice(done.length));
            done = cur;
          }
        }
        return json({ ids: [...shown], pieces, count: ids.length });
      }
      case "POST /api/tokenizer/train": {
        if (!/^[\w.-]+$/.test(body.name)) throw new Error("name: letters, digits, . _ -");
        const w = await loadWorkspace(workspacePath),
          mix = body.mixture ? w.mixtures.find((m) => m.id === body.mixture) : undefined;
        if (body.mixture && !mix) throw new Error(`unknown mixture ${body.mixture}`);
        // a mixture means its text entries with any weight; a curriculum counts by its mean weight over training
        const picks: { source: string; weight: number; lang?: string }[] = mix
          ? mix.entries
              .map((e) => ({ source: e.source, weight: (e.weight + (e.weightEnd ?? e.weight)) / 2, lang: e.lang }))
              .filter((p) => p.weight > 0 && (w.sources.find((x) => x.id === p.source)?.modality ?? "text") === "text")
          : body.sources?.length
            ? body.sources
            : [{ source: body.source, weight: 1 }];
        if (!picks.length) throw new Error(`mixture ${body.mixture} has no weighted text source`);
        const corpora: { texts: string[]; weight: number }[] = [],
          sample: Record<string, string> = {};
        let n = 0;
        for (const p of picks) {
          const cfg = w.sources.find((x) => x.id === p.source);
          if (!cfg || cfg.modality !== "text") throw new Error(`pick a text source (${p.source})`);
          const texts: string[] = [];
          let c = 0;
          for await (const smp of openSource(cfg).samples()) {
            texts.push(smp.raw as string);
            if ((c += (smp.raw as string).length) > 5e6) break;
          } // ponytail: 5M chars cap per source; stream if you need more
          corpora.push({ texts, weight: +p.weight || 1 });
          if (mix?.targets) p.lang ??= cfg.kind === "parallel" ? "parallel" : langOf(texts.join("\n").slice(0, 4000));
          sample[p.source] = texts.join("\n").slice(0, 20000);
          n += c;
        }
        if (mix?.targets) {
          // same split as the batcher: language by target share, then sources of that language by weight
          const of = (l: string) => picks.filter((p) => p.lang === l).reduce((a, p) => a + p.weight, 0),
            shares = picks.map((p) => ((mix.targets![p.lang!] ?? 0) * p.weight) / of(p.lang!));
          if (shares.some((x) => x > 0)) {
            corpora.forEach((x, i) => (x.weight = shares[i]!));
          }
        }
        const baseTok = body.extend ? get(String(body.extend)) : undefined;
        if (baseTok && !(baseTok instanceof BPE)) throw new Error("extend needs a BPE tokenizer");
        const id = `bpe/${body.name}`,
          dir = join(dirname(ckptPath), "tokenizers", body.name),
          base = baseTok as BPE | undefined;
        await trainInWorker({ id, corpora, vocab: +body.vocab || 1000, dir, base: base && { id: base.id, vocab: base.vocab, merges: base.merges } });
        const t = await loadBPE(id, dir);
        unregister(id);
        register(t);
        w.tokenizers = [...(w.tokenizers ?? []).filter((x) => x.id !== id), { id, kind: "bpe", dir }];
        await saveWorkspace(workspacePath, w);
        return json({ id, vocab: t.vocabSize, merges: t.merges.length, chars: n, tokensPerChar: { new: efficiency(t, sample), ...(baseTok ? { base: efficiency(baseTok, sample) } : {}) } });
      }
      case "GET /api/tokenizers": {
        // every tokenizer, flagged custom (trained/imported, removable) and which mixtures use it
        const w = await loadWorkspace(workspacePath);
        await ensureTokenizers(w.tokenizers);
        const custom = new Set((w.tokenizers ?? []).map((t) => t.id));
        return json(
          list().map(({ id, modality, vocabSize }) => ({
            id,
            modality,
            vocabSize,
            custom: custom.has(id),
            imported: imported(c, w.tokenizers, id),
            usedBy: w.mixtures.filter((m) => m.entries.some((e) => e.tokenizer === id)).map((m) => m.id),
          })),
        );
      }
      case "DELETE /api/tokenizer": {
        // forget a trained/imported tokenizer (its files stay on disk); built-ins and ones in use are refused
        const id = String(q.get("id") ?? ""),
          w = await loadWorkspace(workspacePath);
        if (!(w.tokenizers ?? []).some((t) => t.id === id)) throw new Error("only trained or imported tokenizers can be removed");
        const users = w.mixtures.filter((m) => m.entries.some((e) => e.tokenizer === id)).map((m) => m.id);
        if (users.length) throw new Error(`used by mixture(s): ${users.join(", ")}`);
        w.tokenizers = w.tokenizers!.filter((t) => t.id !== id);
        await saveWorkspace(workspacePath, w);
        unregister(id);
        return json({ ok: true });
      }
      case "POST /api/tokenizer/efficiency": // tokens per character of each tokenizer on named snippets (PT, EN, code...)
        return json((body.ids as string[]).map((i) => ({ id: i, tokensPerChar: efficiency(get(i), body.texts as Record<string, string>) })));
      case "POST /api/tokenizer/compare":
        return json(
          compare(
            body.text,
            (body.ids as string[]).map((i) => get(i)),
          ),
        );
    }
  };
