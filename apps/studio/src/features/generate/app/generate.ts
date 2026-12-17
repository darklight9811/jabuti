import type { Opts, Res } from "../domain/schemas";
import { wrap } from "../helpers/prompt";
import { generateOnce } from "../io/query";

/** The same prompt on one or two models with the same seed (random when the seed is empty). */
export const generateAll = ({ models, opts }: { models: string[]; opts: Opts }): Promise<Res[]> => {
  const seed = opts.seed.trim() ? Math.floor(+opts.seed) || 1 : Math.floor(Math.random() * 1e9);
  return Promise.all(models.map((model) => generateOnce({ model, prompt: wrap(opts), n: opts.n, temperature: opts.temperature, topK: opts.topK, seed }).then((r) => ({ ...r, model, n: opts.n }))));
};
