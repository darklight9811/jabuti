import { DEFAULTS, type Settings } from "../domain/types";

const KEY = "jabuti-chat";
export const loadSettings = (): Settings => {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return DEFAULTS;
  }
};
export const saveSettings = (s: Settings) => localStorage.setItem(KEY, JSON.stringify(s));

/** The base prompt: who the model is and how it speaks. Edited in Settings, kept in this browser. */
const BASE = "jabuti-chat-base";
export const loadBase = () => localStorage.getItem(BASE)?.trim() ?? "";
export const saveBase = (t: string) => (t.trim() ? localStorage.setItem(BASE, t.trim()) : localStorage.removeItem(BASE));
