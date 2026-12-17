import { generate } from "../index.ts";
import { get } from "../../tokenizers/index.ts";
import { json, type Ctx } from "../../../context.ts";

/** HTTP routes of the inference feature; `undefined` means "not mine". */
export const routes = (c: Ctx) => async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
  const { st, seed, modelFor } = c;
  switch (key) {
    case "POST /api/generate": {
        const m = body.model || body.base ? await modelFor(body.model ?? `base:${body.base}`) : null, model = m?.model ?? st.job?.c.model ?? (await modelFor("latest")).model, t = get(m?.tokenizer ?? body.tokenizer ?? st.job?.tokenizer ?? "text/bytes");
        // body.parts = text and image/audio pieces in order (base64 files): media is tokenized with image/patch or audio/mulaw in front of the text that follows it
        const media = (kind: string, data: string) => {
          const mt = get(kind === "image" ? "image/patch" : kind === "audio" ? "audio/mulaw" : "");
          if (mt.vocabSize > model.cfg.vocab) throw new Error(`this model cannot read ${kind}: its vocabulary (${model.cfg.vocab}) is smaller than ${mt.id} (${mt.vocabSize}). Train it on a mixture that includes ${kind}.`);
          return mt.encode(new Uint8Array(Buffer.from(String(data), "base64")));
        };
        const pieces: Int32Array[] = Array.isArray(body.parts) ? body.parts.slice(0, 64).map((p: any) => (typeof p.text === "string" ? t.encode(p.text) : media(String(p.kind), p.data))) : [t.encode(body.prompt)];
        const ids = new Int32Array(pieces.reduce((n, p) => n + p.length, 0));
        pieces.reduce((o, p) => (ids.set(p, o), o + p.length), 0);
        const t0 = performance.now(), out = generate(model, ids, { n: +body.n, temperature: +body.temperature, topK: body.topK == null ? 40 : Math.max(0, Math.floor(+body.topK)), ...(body.seed != null && { seed: Math.floor(+body.seed) }) });
        return json({ text: t.decode(out), promptTokens: ids.length, ctx: model.cfg.ctx, ms: Math.round(performance.now() - t0) });
      }
  }
};
