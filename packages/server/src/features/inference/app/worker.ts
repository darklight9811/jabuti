// Generation off the server's main thread, so it keeps answering while a reply is written.
import { GPT, setWeights } from "../../model/index.ts";
import { useBackend } from "../../tensor/index.ts";
import { sample } from "./generate.ts";

declare var self: Worker;
const running = new Set<number>();

self.onmessage = async (e: MessageEvent) => {
  const { id, cancel, backend, cfg, weights, prompt, opts } = e.data;
  if (cancel) return void running.delete(id);
  running.add(id);
  try {
    useBackend(backend);
    const model = new GPT(cfg, 1, false);
    setWeights(model, weights);
    for (const token of sample(model, prompt, opts)) {
      self.postMessage({ id, token });
      await Bun.sleep(0); // lets a cancel, or another request, in between tokens
      if (!running.has(id)) return;
    }
    self.postMessage({ id, done: true });
  } catch (err) {
    self.postMessage({ id, error: (err as Error).message });
  } finally {
    running.delete(id);
  }
};
