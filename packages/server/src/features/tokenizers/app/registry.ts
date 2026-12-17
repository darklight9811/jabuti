import type { Tokenizer } from "../domain/tokenizer.ts";

const tokenizers = new Map<string, Tokenizer<any>>();

export const register = (t: Tokenizer<any>) => {
  if (tokenizers.has(t.id)) throw new Error(`tokenizer already registered: ${t.id}`);
  tokenizers.set(t.id, t);
};
export const get = (id: string): Tokenizer<any> => {
  const t = tokenizers.get(id);
  if (!t) throw new Error(`unknown tokenizer: ${id}`);
  return t;
};
export const list = (modality?: string) =>
  [...tokenizers.values()].filter((t) => !modality || t.modality === modality);
export const has = (id: string) => tokenizers.has(id);
export const unregister = (id: string) => tokenizers.delete(id);
