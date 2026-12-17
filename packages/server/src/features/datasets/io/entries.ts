import { join } from "node:path";
import { Storage } from "../../storage/index.ts";

/** Entries of a folder source: its files. `Storage` rejects keys that would leave the folder. */
export interface Entry { name: string; bytes: number; preview: string }

export const listEntries = async (dir: string): Promise<Entry[]> => {
  const s = new Storage(dir);
  return Promise.all((await s.list()).map(async (name) => { const f = Bun.file(join(dir, name)); return { name, bytes: f.size, preview: new TextDecoder().decode(await f.slice(0, 160).arrayBuffer()).replace(/\s+/g, " ").trim() }; }));
};

const VIEW_MAX = 200_000;
export const readEntry = async (dir: string, name: string) => {
  const s = new Storage(dir);
  if (!(await s.list()).includes(name)) throw new Error("no such entry");
  const f = Bun.file(join(dir, name)), t = new TextDecoder().decode(await f.slice(0, VIEW_MAX).arrayBuffer());
  return f.size > VIEW_MAX ? `${t}\n\n… (showing the first ${VIEW_MAX.toLocaleString()} of ${f.size.toLocaleString()} bytes)` : t;
};

/** New entry; without a name it takes the next free NNN.txt. Never overwrites. */
export const addEntry = async (dir: string, text: string, name?: string) => {
  const s = new Storage(dir);
  if (!text.trim()) throw new Error("entry is empty");
  let key = name?.trim();
  if (!key) { const taken = new Set(await s.list()); let n = taken.size + 1; while (taken.has(`${String(n).padStart(3, "0")}.txt`)) n++; key = `${String(n).padStart(3, "0")}.txt`; }
  else if (await s.has(key)) throw new Error(`${key} already exists`);
  await s.put(key, new TextEncoder().encode(text));
  return key;
};

export const deleteEntry = async (dir: string, name: string) => {
  const s = new Storage(dir);
  if (!(await s.has(name))) throw new Error("no such entry");
  await s.delete(name);
};
