import type { Workspace } from "../domain/source.ts";

/** The studio's state, one JSON file. */
export const loadWorkspace = async (path: string): Promise<Workspace> => {
  const f = Bun.file(path);
  return (await f.exists()) ? await f.json() : { sources: [], mixtures: [] };
};
export const saveWorkspace = (path: string, w: Workspace) => Bun.write(path, JSON.stringify(w, null, 2));
