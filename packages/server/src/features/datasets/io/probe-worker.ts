import { ensureTokenizers } from "../../tokenizers/index.ts";
import { makeBatcher } from "../app/batcher.ts";

// Runs in a worker thread: tokenizing a mixture is CPU work that would freeze the server's event loop.
declare const self: Worker;
self.onmessage = async (e: MessageEvent) => {
  const { sources, mixture, tokenizers, ctx, cache } = e.data;
  if (cache) process.env.JABUTI_TOKENS = cache; // a worker thread does not see env vars set after the process started
  try {
    await ensureTokenizers(tokenizers);
    self.postMessage({ vocab: (await makeBatcher(sources, mixture, { ctx, B: 1, seed: 1 })).vocab });
  } catch (err) {
    self.postMessage({ error: String((err as Error).message ?? err) });
  }
};
