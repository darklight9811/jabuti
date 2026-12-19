import { decodePayload, encodePayload } from "../../distributed/helpers/codecs.ts";
import { GPT, type GPTConfig, getWeights, setWeights } from "../../model/index.ts";

/** File = one JSON header line (config, step) + raw float32 weights. */
export const saveCheckpoint = async (path: string, model: GPT, step: number, extra: Record<string, unknown> = {}) => {
  const w = getWeights(model);
  await Bun.write(path, new Blob([JSON.stringify({ cfg: model.cfg, step, ...extra }) + "\n", w]));
};

/** Store the weights as int8 (per-256 block scale): ~4x smaller on disk and on the wire, loads back as float32 with small rounding error. */
export const quantizeCheckpoint = async (src: string, dst: string) => {
  const { model, step, ...rest } = await loadCheckpoint(src),
    p = encodePayload("int8", getWeights(model));
  await Bun.write(dst, new Blob([JSON.stringify({ ...rest, cfg: model.cfg, step, quant: "int8", n: p.n }) + "\n", p.bytes as BlobPart]));
};

export const loadCheckpoint = async (path: string) => {
  const buf = new Uint8Array(await Bun.file(path).arrayBuffer()),
    nl = buf.indexOf(10);
  const head = JSON.parse(new TextDecoder().decode(buf.subarray(0, nl))) as { cfg: GPTConfig; step: number; quant?: string; n?: number } & Record<string, unknown>;
  const model = new GPT(head.cfg, 1, false);
  setWeights(model, head.quant === "int8" ? decodePayload({ codec: "int8", n: head.n!, bytes: buf.subarray(nl + 1) }) : new Float32Array(buf.slice(nl + 1).buffer));
  return { model, ...head };
};
