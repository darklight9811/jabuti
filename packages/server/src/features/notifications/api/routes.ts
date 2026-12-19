import { json, type Ctx } from "../../../context.ts";

/** HTTP routes of the notifications feature; `undefined` means "not mine". */
export const routes =
  (c: Ctx) =>
  async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
    const { notifications, saveNotifications } = c;
    switch (key) {
      case "GET /api/notifications": {
        const items = notifications();
        return json({ items, unread: items.filter((n) => !n.read).length });
      }
      case "POST /api/notifications/read":
        saveNotifications(notifications().map((n) => (!body?.id || n.id === body.id ? { ...n, read: true } : n)));
        return json({ ok: true }); // no id: all
      case "DELETE /api/notifications":
        saveNotifications(q.get("id") ? notifications().filter((n) => n.id !== q.get("id")) : []);
        return json({ ok: true }); // no id: clear all
    }
  };
