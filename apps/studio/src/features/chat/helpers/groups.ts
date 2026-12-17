import type { Chat } from "../domain/types";

const DAY = 86_400_000;
export const groupOf = (at: number, now = Date.now()) => {
  const start = new Date(now).setHours(0, 0, 0, 0);
  return at >= start ? "Today" : at >= start - DAY ? "Yesterday" : at >= start - 7 * DAY ? "Previous 7 days" : "Older";
};
export const GROUPS = ["Today", "Yesterday", "Previous 7 days", "Older"] as const;
export const byGroup = (chats: Chat[]) => GROUPS.map((g) => [g, chats.filter((c) => groupOf(c.at) === g)] as const).filter(([, l]) => l.length);
