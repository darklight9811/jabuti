import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

/**
 * The server's own small database (settings, secrets such as API keys). One file next to the other server data.
 * Every row carries a user id so accounts can be added later without a migration; today everything is "local".
 * ponytail: the key is stored in plain text in this file; encrypt at rest once there are real users.
 */
export const openDb = (file: string) => {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file, { create: true });
  db.run("CREATE TABLE IF NOT EXISTS settings (user_id TEXT NOT NULL DEFAULT 'local', key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (user_id, key))");
  const get = db.query<{ value: string }, [string, string]>("SELECT value FROM settings WHERE user_id = ? AND key = ?");
  const put = db.query("INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value");
  const del = db.query("DELETE FROM settings WHERE user_id = ? AND key = ?");
  return {
    get: (key: string, user = "local") => get.get(user, key)?.value,
    set: (key: string, value: string, user = "local") => void (value === "" ? del.run(user, key) : put.run(user, key, value)),
    close: () => db.close(),
  };
};
export type Db = ReturnType<typeof openDb>;
