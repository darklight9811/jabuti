import { useEffect, useState } from "react";
import { chatStore } from "./store";
import type { Chat } from "../domain/types";

/** Every saved conversation, loaded once from this browser's IndexedDB. */
export const useStoredChats = (onLoad: (chats: Chat[]) => void) => {
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    chatStore
      .all()
      .then((l) => {
        onLoad(l);
        setLoaded(true);
      })
      .catch(() => {}); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return loaded;
};
