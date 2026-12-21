import { Link } from "@tanstack/react-router";
import { Activity, Bell, House, LayoutGrid, MessageSquare, PanelLeftClose, Plus, Settings, Type, User } from "lucide-react";
import { mb } from "@/shared/lib/format";
import { Logo } from "@/shared/components/logo";
import { useAuthStatus } from "@/features/auth/io/hooks";
import { useNavCategories } from "@/features/shell/app/nav";
import { ThemeIcon } from "@/shared/components/theme-icon";
import { useNotifications } from "@/features/notifications/io/hooks";
import { NotificationsMenu } from "@/features/notifications/ui/notifications-menu";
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
        <NotificationsMenu side="top">
          <button title="Notifications" aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"} className="relative shrink-0 rounded-md p-2 hover:bg-accent">
            <Bell className={`size-4 ${unread > 0 ? "text-destructive" : "text-muted-foreground"}`} />
            {unread > 0 && <span className="absolute -top-1.5 -right-1.5 rounded-full bg-destructive px-1.5 text-[10px] text-white">{unread}</span>}
          </button>
        </NotificationsMenu>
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

/** The folded sidebar: one icon per page, so you can still move around. The logo opens the full sidebar again. */
export function IconRail({ onExpand }: { onExpand: () => void }) {
  const { data } = useServerState(),
    n = useOperations().ops.length,
    unread = useNotifications().data?.unread ?? 0,
    categories = useNavCategories();
  const can = !!data && (!!data.training || data.runs.length + data.bases.length + data.adapters.length > 0);
  const item = "relative grid size-10 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground";
  const neutral = (to: string, label: string, icon: React.ReactNode) => (
    <Link key={to} to={to} title={label} aria-label={label} activeOptions={{ exact: true }} className={item} activeProps={{ className: "bg-primary/15 text-primary ring-1 ring-primary/60" }}>
      {icon}
    </Link>
  );
  return (
    <nav className="rail hidden w-16 shrink-0 flex-col items-center gap-1 overflow-y-auto border-r py-4 md:flex">
      <button title="Show the sidebar" aria-label="Show the sidebar" onClick={onExpand} className="mb-2 grid size-10 shrink-0 place-items-center rounded-lg bg-primary shadow-md hover:bg-primary/90">
        <span aria-hidden className="block size-5 bg-primary-foreground [mask:url(/logo.svg)_center/contain_no-repeat]" />
      </button>
      {can ? (
        <Link to="/chat" title="Chat" aria-label="Chat" className={`${item} !bg-primary/15 !text-primary hover:!bg-primary/25`} activeProps={{ className: "ring-2 ring-ring" }}>
          <MessageSquare className="size-5" />
        </Link>
      ) : (
        <span aria-disabled="true" title="Train or import a model first" className={`${item} cursor-not-allowed opacity-40`}>
          <MessageSquare className="size-5" />
        </span>
      )}
      {neutral("/", "Home", <House className="size-5" />)}
      {neutral("/services", "Services", <LayoutGrid className="size-5" />)}
      {categories.map((c) => (
        <div key={c.id} className="flex flex-col items-center gap-1">
          <span className="my-1 h-px w-6 bg-border" />
          {c.services.map((s) => (
            <Link
              key={s.path}
              to={s.path}
              title={s.label}
              aria-label={s.label}
              activeOptions={{ exact: s.path !== "/entries" }}
              style={{ "--a": s.a, "--b": s.b } as React.CSSProperties}
              className="svc grid size-10 shrink-0 place-items-center rounded-lg"
            >
              <ThemeIcon name={s.icon} from={s.a} to={s.b} className="size-5" />
            </Link>
          ))}
        </div>
      ))}
      <span className="my-1 h-px w-6 bg-border" />
      {neutral("/settings", "Settings", <Settings className="size-5" />)}
      {neutral("/tokenizers", "Tokenizers", <Type className="size-5" />)}
      <div className="mt-auto flex flex-col items-center gap-1">
        <Link to="/operations" title="Operations" aria-label="Operations" className={item} activeProps={{ className: "bg-primary/15 text-primary ring-1 ring-primary/60" }}>
          <Activity className={`size-5 ${n > 0 ? "animate-pulse text-primary" : ""}`} />
        </Link>
        <NotificationsMenu>
          <button title="Notifications" aria-label="Notifications" className={item}>
            <Bell className={`size-5 ${unread > 0 ? "text-destructive" : ""}`} />
            {unread > 0 && <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-destructive" />}
          </button>
        </NotificationsMenu>
      </div>
    </nav>
  );
}

/** The sidebar: chat first, then the pages in the order of the process. Its width is resizable and remembered. */
export function Sidebar({ open, onNavigate, width, onFold, folded }: { open: boolean; onNavigate: () => void; width: number; onFold: () => void; folded: boolean }) {
  const categories = useNavCategories();
  return (
    <nav
      onClick={onNavigate}
      className={`${open ? "flex" : "hidden"} min-h-0 flex-1 flex-col overflow-y-auto border-r p-4 ${folded ? "md:hidden" : "md:flex"} md:w-[var(--nav)] md:flex-none md:shrink-0`}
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
      {categories.map((c) => {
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
