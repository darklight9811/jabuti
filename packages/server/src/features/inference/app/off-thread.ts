import { getWeights, type GPT } from "../../model/index.ts";
import { backend } from "../../tensor/index.ts";
import type { SampleOpts } from "./generate.ts";

let worker: Worker | null = null,
  seq = 0;
const jobs = new Map<number, (m: { token?: number; done?: boolean; error?: string }) => void>();

const start = () => {
  const w = new Worker(new URL("./worker.ts", import.meta.url));
  w.onmessage = (e) => jobs.get(e.data.id)?.(e.data);
  w.onerror = (e) => {
    worker = null;
    w.terminate();
    for (const job of jobs.values()) job({ error: e.message });
  };
  (w as unknown as { unref(): void }).unref(); // an idle worker does not keep the process running
  return w;
};

/** `generate` in a worker thread (one, shared: requests take turns token by token), with the server's backend and a copy of the weights. */
export const generateOffThread = (model: GPT, prompt: Int32Array, opts: SampleOpts, onToken?: (ids: Int32Array) => void, signal?: AbortSignal) =>
  new Promise<Int32Array>((resolve, reject) => {
    const id = ++seq,
      out: number[] = [],
      w = (worker ??= start());
    const end = () => {
      jobs.delete(id);
      signal?.removeEventListener("abort", abort);
    };
    const abort = () => {
      w.postMessage({ id, cancel: true });
      end();
      reject(new Error("cancelled"));
    };
    jobs.set(id, (m) => {
      if (m.error !== undefined) {
        end();
        reject(new Error(m.error));
      } else if (m.done) {
        end();
        resolve(Int32Array.from(out));
      } else {
        out.push(m.token!);
        onToken?.(Int32Array.from(out));
      }
    });
    signal?.addEventListener("abort", abort);
    w.postMessage({ id, backend: backend().id, cfg: model.cfg, weights: getWeights(model), prompt, opts });
  });
