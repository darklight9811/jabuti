import { useSyncExternalStore } from "react";

const EVENT = "jabuti-flag";

/** A small setting kept in localStorage that every component reading it sees change at once. */
export const setFlag = (key: string, value: string) => {
  localStorage.setItem(key, value);
  window.dispatchEvent(new Event(EVENT));
};
export const useFlag = (key: string) =>
  useSyncExternalStore(
    (cb) => {
      window.addEventListener(EVENT, cb);
      return () => window.removeEventListener(EVENT, cb);
    },
    () => localStorage.getItem(key),
  );

/** Layout flags: the studio sidebar ("1" = hidden) and the chat's conversation list ("off" = hidden). Only one of the two is open at a time on the chat page. */
export const NAV_FOLDED = "jabuti-nav-folded";
export const CHAT_RAIL = "jabuti-chat-rail";
/** Sidebar pages the person turned off: a JSON list of paths. */
export const NAV_HIDDEN = "jabuti-nav-hidden";
