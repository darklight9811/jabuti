import { Link } from "@tanstack/react-router";
import { Activity, Bell, MessageSquare, Plus, User } from "lucide-react";
import { mb } from "@/shared/lib/format";
import { Logo } from "@/shared/components/logo";
import { useAuthStatus } from "@/features/auth/io/hooks";
import { NAV_GROUPS } from "@/features/shell/domain/nav";
import { useNotifications } from "@/features/notifications/io/hooks";
import { useOperations } from "@/features/operations/io/hooks";
import { useServerState } from "@/features/workspace/io/hooks";

/** First thing in the sidebar. Off until there is a model to talk to. */
function ChatButton() {
  const { data } = useServerState();
  const can = !!data && (!!data.training || data.runs.length + data.bases.length + data.adapters.length > 0);
  const cls = "flex w-full items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium";
  return can ? (
    <Link to="/chat" className={`${cls} bg-primary text-primary-foreground hover:bg-primary/90 [&.active]:ring-2 [&.active]:ring-ring`}>
      <MessageSquare className="size-4" /> Chat
    </Link>
  ) : (
    <span aria-disabled="true" title="Train or import a model first" className={`${cls} cursor-not-allowed bg-muted text-muted-foreground opacity-60`}>
      <MessageSquare className="size-4" /> Chat
    </span>
  );
}

/** Bottom of the sidebar: operations (how many are running), then who is signed in beside the notifications bell. */
function OperationsLink() {
  const n = useOperations().ops.length,
    unread = useNotifications().data?.unread ?? 0,
    user = useAuthStatus().data?.user;
  return (
    <div className="mt-auto grid grid-cols-1 gap-2 border-t pt-3">
      <Link to="/operations" className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm hover:bg-accent" activeProps={{ className: "bg-accent font-medium" }}>
        <Activity className={`size-4 ${n > 0 ? "animate-pulse text-primary" : "text-muted-foreground"}`} /> <span className="flex-1">Operations</span>
        {n > 0 && <span className="rounded-full bg-primary px-2 text-xs text-primary-foreground">{n}</span>}
      </Link>
      <div className="flex items-center gap-2">
        <Link to="/settings" title="Your account" className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent">
          <User className="size-4 shrink-0 text-muted-foreground" /> <span className="truncate">{user?.name}</span>
        </Link>
        <Link
          to="/notifications"
          title="Notifications"
          aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
          className="relative shrink-0 rounded-md border p-2 hover:bg-accent"
          activeProps={{ className: "bg-accent" }}
        >
          <Bell className={`size-4 ${unread > 0 ? "text-destructive" : "text-muted-foreground"}`} />
          {unread > 0 && <span className="absolute -top-1.5 -right-1.5 rounded-full bg-destructive px-1.5 text-[10px] text-white">{unread}</span>}
        </Link>
      </div>
    </div>
  );
}

/** The sidebar: chat first, then the pages in the order of the process. Its width is resizable and remembered. */
export function Sidebar({ open, onNavigate, width }: { open: boolean; onNavigate: () => void; width: number }) {
  return (
    <nav
      onClick={onNavigate}
      className={`${open ? "flex" : "hidden"} min-h-0 flex-1 flex-col overflow-y-auto border-r bg-card p-4 md:flex md:w-[var(--nav)] md:flex-none md:shrink-0`}
      style={{ "--nav": `${width}px` } as React.CSSProperties}
    >
      <h1 className="mb-3 hidden items-center gap-2 text-lg font-semibold text-primary md:flex">
        <Logo className="size-7" /> jabuti
      </h1>
      <div className="mb-2">
        <ChatButton />
      </div>
      {NAV_GROUPS.map(([group, links]) => (
        <div key={group}>
          {group && <h3 className="mx-3 mt-4 mb-1 text-[11px] font-medium tracking-widest text-muted-foreground uppercase">{group}</h3>}
          {links.map(([to, label]) => {
            const link = (
              <Link
                key={to}
                to={to}
                activeOptions={{ exact: to !== "/entries" }}
                className={`block rounded-md px-3 py-2 text-sm hover:bg-accent ${to === "/entries" ? "flex-1" : ""}`}
                activeProps={{ className: "bg-accent font-medium" }}
              >
                {label}
              </Link>
            );
            return to === "/entries" ? (
              <div key={to} className="flex items-center rounded-md hover:bg-accent">
                {link}
                <Link to="/datasets" title="Import a dataset" className="shrink-0 rounded-md p-2 hover:bg-primary/20">
                  <Plus className="size-4" />
                </Link>
              </div>
            ) : (
              link
            );
          })}
        </div>
      ))}
      <OperationsLink />
    </nav>
  );
}
