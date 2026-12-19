import { sources } from "@/features/workspace/io/collections";

/** Point at a folder that already holds files: no copying, it becomes a folder source as is. Returns the new id. */
export const registerFolder = (f: { name: string; path: string; lic: string; mod: string }) => {
  const id = f.name.trim();
  sources.insert({ id, kind: "folder", modality: f.mod, path: f.path.trim(), license: f.lic.trim() || undefined } as never);
  return id;
};
export const setLicense = (id: string, value: string) =>
  sources.update(id, (d) => {
    d.license = value.trim() || undefined;
  });
export const setDedup = (id: string, on: boolean) =>
  sources.update(id, (d) => {
    d.dedup = on;
  });
/** 0 turns it off. */
export const setNearDedup = (id: string, v: number) =>
  sources.update(id, (d) => {
    d.nearDedup = v > 0 && v <= 1 ? v : undefined;
  });
export const removeSource = (id: string) => sources.delete(id);
