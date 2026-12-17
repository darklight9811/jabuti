/** Conversations live in this browser's IndexedDB (blobs included), one record per chat. */
export type Att = { kind: "image" | "audio"; name: string; blob: Blob; data: string }; // data: base64 of what the server reads (PNG / 8 kHz WAV)
/** Text handed to the model along with a user message: passages found in the user's data, or the result of an MCP tool the user ran. */
export type Ctx = { kind: "data" | "tool"; label: string; text: string };
/** A tool the model asked for during a reply, and what it returned. */
export type Call = { server: string; tool: string; args: unknown; result: string; isError: boolean };
export type Msg = { id: string; role: "user" | "assistant"; text: string; at: number; files?: Att[]; context?: Ctx[]; reasoning?: string; calls?: Call[]; error?: string; note?: string };
export type Chat = { id: string; title: string; at: number; msgs: Msg[]; titled?: boolean }; // titled: the model (or you) already chose the name

const open = () => new Promise<IDBDatabase>((ok, fail) => {
  const r = indexedDB.open("jabuti-chat", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("chats", { keyPath: "id" });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => fail(r.error);
});
const run = async <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) => {
  const db = await open();
  return new Promise<T>((ok, fail) => { const r = f(db.transaction("chats", mode).objectStore("chats")); r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); }).finally(() => db.close());
};
export const chatStore = {
  all: () => run("readonly", (s) => s.getAll() as IDBRequest<Chat[]>),
  put: (c: Chat) => run("readwrite", (s) => s.put(c)),
  del: (id: string) => run("readwrite", (s) => s.delete(id)),
};
