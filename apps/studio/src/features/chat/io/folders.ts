import { useMemo } from "react";
import { setFlag, useFlag } from "@/shared/lib/flag";
import type { Folder } from "../domain/types";

const KEY = "jabuti-chat-folders";
/** The chat list's folders, kept in this browser. (Chats keep which folder they are in.) */
export const useFolders = (): Folder[] => {
  const raw = useFlag(KEY);
  return useMemo(() => {
    try {
      const v = JSON.parse(raw ?? "[]");
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }, [raw]);
};
export const saveFolders = (f: Folder[]) => setFlag(KEY, JSON.stringify(f));
