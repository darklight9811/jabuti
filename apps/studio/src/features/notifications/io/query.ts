import { queryOptions } from "@tanstack/react-query";
import { type } from "arktype";
import { api } from "@/shared/lib/api";
import { Ok, act } from "@/shared/lib/query";

export const Notifications = type({
  items: type({ id: "string", level: "'error' | 'success' | 'info'", title: "string", "detail?": "string", "job?": "string", to: "string", at: "number", read: "boolean" }).array(),
  unread: "number",
});
export type Notice = (typeof Notifications.infer)["items"][number];

/** Polled slowly: it feeds the badge in the sidebar, which is on every page. */
export const notificationsQuery = () => queryOptions({ queryKey: ["notifications"], queryFn: () => api(Notifications, "GET", "notifications"), refetchInterval: 4000 });
export const markRead = act(Ok, "POST", "notifications/read", [["notifications"]]);
export const clearNotices = act(Ok, "DELETE", (b: { id?: string }) => (b.id ? `notifications?id=${b.id}` : "notifications"), [["notifications"]]);
