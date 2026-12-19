import { fitTurns, room } from "../index.ts";
import { generateOffThread } from "../app/off-thread.ts";
import { ensureTokenizers, get } from "../../tokenizers/index.ts";
import { loadWorkspace } from "../../datasets/index.ts";
import { json, type Ctx } from "../../../context.ts";

/** HTTP routes of the inference feature; `undefined` means "not mine". */
export const routes =
  (c: Ctx) =>
  async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
    const { st, seed, modelFor, workspacePath } = c;
    switch (key) {
      case "POST /api/generate": {
        await ensureTokenizers((await loadWorkspace(workspacePath)).tokenizers); // a model trained with its own tokenizer, asked for right after a restart
        const m = body.model || body.base ? await modelFor(body.model ?? `base:${body.base}`) : null,
          model = m?.model ?? st.job?.c.model ?? (await modelFor("latest")).model,
          t = get(m?.tokenizer ?? body.tokenizer ?? st.job?.tokenizer ?? "text/bytes");
        // body.parts = text and image/audio pieces in order (base64 files): media is tokenized with image/patch or audio/mulaw in front of the text that follows it
        const media = (kind: string, data: string) => {
          const mt = get(kind === "image" ? "image/patch" : kind === "audio" ? "audio/mulaw" : "");
          if (mt.vocabSize > model.cfg.vocab)
            throw new Error(`this model cannot read ${kind}: its vocabulary (${model.cfg.vocab}) is smaller than ${mt.id} (${mt.vocabSize}). Train it on a mixture that includes ${kind}.`);
          return mt.encode(new Uint8Array(Buffer.from(String(data), "base64")));
        };
        const pieces: Int32Array[] = Array.isArray(body.parts)
          ? body.parts.slice(0, 64).map((p: any) => (typeof p.text === "string" ? t.encode(p.text) : media(String(p.kind), p.data)))
          : [t.encode(body.prompt)];
        const n = +body.n,
          fit = fitTurns(
            pieces,
            pieces.map((_, i) => !!body.parts?.[i]?.turn),
            model.cfg.ctx - n + 1,
          );
        const ids = new Int32Array(fit.pieces.reduce((n, p) => n + p.length, 0));
        fit.pieces.reduce((o, p) => (ids.set(p, o), o + p.length), 0);
        const opts = { n, temperature: +body.temperature, topK: body.topK == null ? 40 : Math.max(0, Math.floor(+body.topK)), ...(body.seed != null && { seed: Math.floor(+body.seed) }) };
        const t0 = performance.now(),
          { ctx } = model.cfg;
        const reply = (out: Int32Array) => ({
          text: t.decode(out),
          promptTokens: ids.length,
          dropped: fit.dropped,
          ctx: ids.length + n - 1 > ctx ? room(ctx, n) : ctx,
          ms: Math.round(performance.now() - t0),
        });
        if (!body.stream) return json(reply(await generateOffThread(model, ids, opts)));
        // one JSON object per line: the text so far after each token, then the whole answer with `done`
        const stop = new AbortController(),
          bytes = new TextEncoder();
        return new Response(
          new ReadableStream({
            start(out) {
              const line = (v: object) => out.enqueue(bytes.encode(`${JSON.stringify(v)}\n`));
              generateOffThread(
                model,
                ids,
                opts,
                (soFar) => {
                  const text = t.decode(soFar);
                  if (typeof text === "string" && !text.endsWith("\uFFFD")) line({ text });
                },
                stop.signal,
              ) // a character cut in half waits for its next byte
                .then(
                  (all) => {
                    line({ ...reply(all), done: true });
                    out.close();
                  },
                  (e: Error) => {
                    if (!stop.signal.aborted) {
                      line({ error: e.message });
                      out.close();
                    }
                  },
                );
            },
            cancel() {
              stop.abort();
            },
          }),
          { headers: { "content-type": "application/x-ndjson", "cache-control": "no-cache" } },
        );
      }
    }
  };
