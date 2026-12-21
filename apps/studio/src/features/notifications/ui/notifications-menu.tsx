import { Link, useNavigate } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { useMarkRead, useNotifications } from "@/features/notifications/io/hooks";

const dot = { error: "bg-destructive", success: "bg-emerald-400", info: "bg-primary" } as const;

/** The bell's popout: the latest notices, each openable and markable as read, and a link to the full page. The trigger is whatever it wraps. */
export function NotificationsMenu({ children, side = "right" }: { children: ReactNode; side?: "right" | "top" }) {
  const [open, setOpen] = useState(false),
    { data } = useNotifications(),
    read = useMarkRead(),
    go = useNavigate();
  const items = (data?.items ?? []).slice(0, 6);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent side={side} className="w-80" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3">
          <b className="text-sm">Notifications</b>
          <button className="text-xs text-primary hover:underline disabled:pointer-events-none disabled:text-muted-foreground" disabled={!data?.unread} onClick={() => read.mutate({})}>
            Mark all as read
          </button>
        </div>
        <div className="max-h-96 overflow-y-auto">
          {!items.length && <p className="px-4 pb-4 text-sm text-muted-foreground">{data ? "Nothing yet." : "Loading…"}</p>}
          {items.map((n) => (
            <div key={n.id} className="group flex items-start gap-2 px-4 py-2 hover:bg-muted">
              <span className={`mt-1.5 size-2 shrink-0 rounded-full ${n.read ? "bg-muted-foreground/30" : dot[n.level]}`} />
              <button
                className="min-w-0 flex-1 text-left"
                onClick={() => {
                  if (!n.read) read.mutate({ id: n.id });
                  setOpen(false);
                  void go({ to: n.to });
                }}
              >
                <span className={`block truncate text-sm ${n.read ? "text-muted-foreground" : "font-medium"}`}>{n.title}</span>
                {n.detail && <span className="block truncate text-xs text-muted-foreground">{n.detail}</span>}
                <span className="block text-[11px] text-muted-foreground">{new Date(n.at).toLocaleString()}</span>
              </button>
              {!n.read && (
                <button title="Mark as read" aria-label="Mark as read" className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground" onClick={() => read.mutate({ id: n.id })}>
                  <Check className="size-4" />
                </button>
              )}
            </div>
          ))}
        </div>
        <Link to="/notifications" onClick={() => setOpen(false)} className="block border-t px-4 py-3 text-center text-sm text-primary hover:bg-muted">
          Open notifications
        </Link>
      </PopoverContent>
    </Popover>
  );
}
