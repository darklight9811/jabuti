import { GPT } from "../domain/gpt.ts";
import { copyBase, getWeights, setWeights } from "../helpers/weights.ts";
import type { LoraConfig } from "../domain/gpt.ts";

/** Same base weights with fresh (identity) adapters attached. */
export const withLora = (base: GPT, lora: LoraConfig, seed = 1) => {
  const m = new GPT({ ...base.cfg, lora }, seed);
  copyBase(m, base);
  return m;
};

/** Fold adapters into the base weights: W += A·B·alpha/rank. Returns a plain model. */
export const mergeLora = (m: GPT) => {
  const { lora, ...cfg } = m.cfg;
  if (!lora) throw new Error("model has no adapters");
  const out = new GPT(cfg, 1, false),
    by = new Map(m.params.map((p) => [p.name, p.t])),
    k = lora.alpha / lora.rank;
  copyBase(out, m);
  for (const { name, t } of out.params) {
    const a = by.get(`${name}.A`),
      b = by.get(`${name}.B`);
    if (!a || !b) continue;
    const [R, C] = t.shape as [number, number],
      r = lora.rank;
    for (let i = 0; i < R; i++)
      for (let j = 0; j < C; j++) {
        let s = 0;
        for (let x = 0; x < r; x++) s += a.data[i * r + x]! * b.data[x * C + j]!;
        t.data[i * C + j]! += s * k;
      }
  }
  return out;
};

/** Adapter file = JSON header line (config, base reference, step) + only the adapter floats. */
export const saveAdapter = async (path: string, m: GPT, meta: Record<string, unknown> & { step: number }) => {
  await Bun.write(path, new Blob([JSON.stringify({ cfg: m.cfg, ...meta }) + "\n", getWeights(m, true)]));
};

export const readAdapter = async (path: string) => {
  const buf = new Uint8Array(await Bun.file(path).arrayBuffer()),
    nl = buf.indexOf(10);
  return {
    head: JSON.parse(new TextDecoder().decode(buf.subarray(0, nl))) as { cfg: import("../domain/gpt.ts").GPTConfig; step: number } & Record<string, unknown>,
    weights: new Float32Array(buf.slice(nl + 1).buffer),
  };
};

/** Rebuild base + adapter from a file. */
export const applyAdapter = async (path: string, base: GPT) => {
  const { head, weights } = await readAdapter(path),
    m = withLora(base, head.cfg.lora!);
  setWeights(m, weights, true);
  return m;
};
