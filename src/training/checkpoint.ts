import { GPT, type GPTConfig, getWeights, setWeights } from "../model/index.ts";

/** File = one JSON header line (config, step) + raw float32 weights. */
export const saveCheckpoint = async (path: string, model: GPT, step: number, extra: Record<string, unknown> = {}) => {
  const w = getWeights(model);
  await Bun.write(path, new Blob([JSON.stringify({ cfg: model.cfg, step, ...extra }) + "\n", w]));
};

export const loadCheckpoint = async (path: string) => {
  const buf = new Uint8Array(await Bun.file(path).arrayBuffer()), nl = buf.indexOf(10);
  const head = JSON.parse(new TextDecoder().decode(buf.subarray(0, nl))) as { cfg: GPTConfig; step: number } & Record<string, unknown>;
  const model = new GPT(head.cfg);
  setWeights(model, new Float32Array(buf.slice(nl + 1).buffer));
  return { model, ...head };
};
