import { loadSettings, saveSettings } from "@/features/chat/io/settings";
import type { Model } from "../domain/schemas";
import { modelRef } from "../helpers/format";

/** Make this model the one the chat talks to. */
export const chatWith = (m: Model) => saveSettings({ ...loadSettings(), model: modelRef(m) });
