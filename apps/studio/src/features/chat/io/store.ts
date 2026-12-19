import type { Chat } from "../domain/types";

/** Conversations live in this browser's IndexedDB (blobs included), one record per chat. */
const open = () =>
  new Promise<IDBDatabase>((ok, fail) => {
    const r = indexedDB.open("jabuti-chat", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("chats", { keyPath: "id" });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
const run = async <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) => {
  const db = await open();
  return new Promise<T>((ok, fail) => {
    const r = f(db.transaction("chats", mode).objectStore("chats"));
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  }).finally(() => db.close());
};
export const chatStore = {
  all: () => run("readonly", (s) => s.getAll() as IDBRequest<Chat[]>),
  put: (c: Chat) => run("readwrite", (s) => s.put(c)),
  del: (id: string) => run("readwrite", (s) => s.delete(id)),
};
