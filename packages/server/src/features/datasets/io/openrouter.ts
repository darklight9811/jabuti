import type { GeneratedFile } from "../app/generate.ts";

export interface OpenRouterOpts { apiKey: string; model: string; instruction: string; count: number; temperature?: number; get?: typeof fetch }

const URL = process.env.OPENROUTER_URL ?? "https://openrouter.ai/api/v1/chat/completions"; // the env var lets tests point at a local fake
const SYSTEM = "You write training documents for a language model. Reply with the document text only: no preface, no markdown fences, no commentary about the task.";

/** Ask an OpenRouter model for `count` documents (one request each, 4 at a time). Failed requests are reported, not fatal. */
export const generateText = async (o: OpenRouterOpts) => {
  if (!o.apiKey) throw new Error("no OpenRouter API key: add one in Settings");
  if (!o.model) throw new Error("no model: pick one in Settings or here");
  const n = Math.min(200, Math.max(1, Math.floor(o.count) || 1)), get = o.get ?? fetch;
  const files: GeneratedFile[] = [], failed: { url: string; why: string }[] = [];
  const one = async (i: number) => {
    const res = await get(URL, {
      method: "POST", headers: { authorization: `Bearer ${o.apiKey}`, "content-type": "application/json", "x-title": "jabuti" },
      body: JSON.stringify({ model: o.model, temperature: o.temperature ?? 1, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: `${o.instruction}\n\nThis is document ${i + 1} of ${n}: make it different from the others (new topic, angle or wording).` }] }),
    });
    const j = (await res.json().catch(() => ({}))) as { choices?: { message?: { content?: string } }[]; error?: { message?: string } };
    if (!res.ok) throw new Error(j.error?.message ?? `HTTP ${res.status}`);
    const text = j.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error("empty answer");
    files.push({ path: `${String(i + 1).padStart(3, "0")}.txt`, text });
  };
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, n) }, async () => { for (let i = next++; i < n; i = next++) await one(i).catch((e) => { failed.push({ url: `document ${i + 1}`, why: String(e.message ?? e) }); }); }));
  // a key or model that is simply wrong fails every request; say why instead of saving nothing silently
  if (!files.length) throw new Error(failed[0]?.why ?? "no documents generated");
  return { files: files.sort((a, b) => a.path.localeCompare(b.path)), failed };
};
