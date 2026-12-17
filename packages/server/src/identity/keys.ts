import { chmodSync } from "node:fs";
import { loadIdentity, newIdentity, type Identity } from "../governance/index.ts";

/** Key file with owner-only permissions (best effort on Windows, where chmod is a no-op). */
export const loadKey = async (path: string): Promise<Identity> => {
  const existed = await Bun.file(path).exists(), id = await loadIdentity(path);
  if (!existed) try { chmodSync(path, 0o600); } catch {}
  return id;
};
export { newIdentity };
