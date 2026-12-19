import { trainBPEWeighted } from "../app/text/bpe-train.ts";
import { BPE, saveBPE } from "../app/text/bpe.ts";

// Runs in a worker thread: learning the merges is minutes of CPU work that would freeze the server's event loop.
declare const self: Worker;
self.onmessage = async (e: MessageEvent) => {
  const { id, corpora, vocab, dir, base } = e.data;
  try {
    await saveBPE(dir, trainBPEWeighted(id, corpora, vocab, base && new BPE(base.id, base.vocab, base.merges)));
    self.postMessage({});
  } catch (err) {
    self.postMessage({ error: String((err as Error).message ?? err) });
  }
};
