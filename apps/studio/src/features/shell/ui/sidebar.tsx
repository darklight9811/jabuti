import { Link } from "@tanstack/react-router";
import { Activity, Bell, House, LayoutGrid, MessageSquare, PanelLeftClose, Plus, Settings, Type, User } from "lucide-react";
import { mb } from "@/shared/lib/format";
import { Logo } from "@/shared/components/logo";
import { useAuthStatus } from "@/features/auth/io/hooks";
import { CATEGORIES } from "@/features/shell/domain/theme";
import { ThemeIcon } from "@/shared/components/theme-icon";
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
      <Link to="/operations" className="flex items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent" activeProps={{ className: "bg-accent font-medium" }}>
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
          className="relative shrink-0 rounded-md p-2 hover:bg-accent"
          activeProps={{ className: "bg-accent" }}
        >
          <Bell className={`size-4 ${unread > 0 ? "text-destructive" : "text-muted-foreground"}`} />
          {unread > 0 && <span className="absolute -top-1.5 -right-1.5 rounded-full bg-destructive px-1.5 text-[10px] text-white">{unread}</span>}
        </Link>
      </div>
    </div>
  );
}

/** A page outside the three areas: plain, in the studio's own colours. */
const NeutralLink = ({ to, label, icon }: { to: string; label: string; icon: React.ReactNode }) => (
  <Link to={to} activeOptions={{ exact: true }} className="flex items-center gap-2.5 rounded-md px-3 py-2 text-sm text-foreground hover:bg-accent" activeProps={{ className: "bg-accent font-medium" }}>
    {icon} {label}
  </Link>
);

/** The sidebar: chat first, then the pages in the order of the process. Its width is resizable and remembered. */
export function Sidebar({ open, onNavigate, width, onFold }: { open: boolean; onNavigate: () => void; width: number; onFold: () => void }) {
  return (
    <nav
      onClick={onNavigate}
      className={`${open ? "flex" : "hidden"} min-h-0 flex-1 flex-col overflow-y-auto border-r p-4 md:flex md:w-[var(--nav)] md:flex-none md:shrink-0`}
      style={{ "--nav": `${width}px` } as React.CSSProperties}
    >
      <div className="mb-3 hidden items-center justify-between md:flex">
        <h1 className="flex items-center gap-2 text-lg font-semibold text-primary">
          <Logo className="size-7" /> jabuti
        </h1>
        <button
          title="Hide the sidebar"
          aria-label="Hide the sidebar"
          onClick={(e) => {
            e.stopPropagation();
            onFold();
          }}
          className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <PanelLeftClose className="size-4" />
        </button>
      </div>
      <div className="mb-2">
        <ChatButton />
      </div>
      <NeutralLink to="/" label="Home" icon={<House className="size-4 text-muted-foreground" />} />
      <NeutralLink to="/services" label="Services" icon={<LayoutGrid className="size-4 text-muted-foreground" />} />
      {CATEGORIES.map((c) => {
        const from = c.services[0]!.a,
          to = c.services.at(-1)!.b;
        return (
          <div key={c.id}>
            <h3 className="mx-3 mt-4 mb-1 flex items-center gap-1.5 text-[11px] font-semibold tracking-widest uppercase" style={{ color: c.color }}>
              <ThemeIcon name={c.icon} from={from} to={to} className="size-4" /> {c.label}
            </h3>
            {c.services.map((s) => {
              const link = (
                <Link
                  key={s.path}
                  to={s.path}
                  activeOptions={{ exact: s.path !== "/entries" }}
                  style={{ "--a": s.a, "--b": s.b } as React.CSSProperties}
                  className={`svc flex items-center gap-2.5 rounded-md px-3 py-2 text-sm text-foreground ${s.path === "/entries" ? "flex-1" : ""}`}
                >
                  <ThemeIcon name={s.icon} from={s.a} to={s.b} /> {s.label}
                </Link>
              );
              return s.path === "/entries" ? (
                <div key={s.path} className="flex items-center rounded-md hover:bg-accent">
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
        );
      })}
      <h3 className="mx-3 mt-4 mb-1 text-[11px] font-medium tracking-widest text-muted-foreground uppercase">Config</h3>
      <NeutralLink to="/settings" label="Settings" icon={<Settings className="size-4 text-muted-foreground" />} />
      <NeutralLink to="/tokenizers" label="Tokenizers" icon={<Type className="size-4 text-muted-foreground" />} />
      <OperationsLink />
    </nav>
  );
}
