import { Link } from "@tanstack/react-router";
import { MessageSquare, Plus } from "lucide-react";
import { mb } from "@/shared/lib/format";
import { NAV_GROUPS } from "@/features/shell/domain/nav";
import { useServerState } from "@/features/workspace/io/hooks";

/** First thing in the sidebar. Off until there is a model to talk to. */
function ChatButton() {
  const { data } = useServerState();
  const can = !!data && data.runs.length + data.bases.length + data.adapters.length > 0;
  const cls = "flex w-full items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium";
  return can
    ? <Link to="/chat" className={`${cls} bg-primary text-primary-foreground hover:bg-primary/90 [&.active]:ring-2 [&.active]:ring-ring`}><MessageSquare className="size-4" /> Chat</Link>
    : <span aria-disabled="true" title="Train or import a model first" className={`${cls} cursor-not-allowed bg-muted text-muted-foreground opacity-60`}><MessageSquare className="size-4" /> Chat</span>;
}

/** The sidebar: chat first, then the pages in the order of the process. Its width is resizable and remembered. */
export function Sidebar({ open, onNavigate, width }: { open: boolean; onNavigate: () => void; width: number }) {
  return (
        <nav onClick={onNavigate} className={`${open ? "block" : "hidden"} min-h-0 flex-1 overflow-y-auto border-r bg-card p-4 md:block md:w-[var(--nav)] md:flex-none md:shrink-0`} style={{ "--nav": `${width}px` } as React.CSSProperties}>
          <h1 className="mb-3 hidden text-lg font-semibold text-primary md:block">🐢 jabuti</h1>
          <div className="mb-2"><ChatButton /></div>
          {NAV_GROUPS.map(([group, links]) => (
            <div key={group}>
              {group && <h3 className="mx-3 mt-4 mb-1 text-[11px] font-medium tracking-widest text-muted-foreground uppercase">{group}</h3>}
              {links.map(([to, label]) => {
                const link = <Link key={to} to={to} activeOptions={{ exact: to !== "/entries" }} className={`block rounded-md px-3 py-2 text-sm hover:bg-accent ${to === "/entries" ? "flex-1" : ""}`} activeProps={{ className: "bg-accent font-medium" }}>{label}</Link>;
                return to === "/entries" ? <div key={to} className="flex items-center rounded-md hover:bg-accent">{link}<Link to="/datasets" title="Import a dataset" className="shrink-0 rounded-md p-2 hover:bg-primary/20"><Plus className="size-4" /></Link></div> : link;
              })}
            </div>
          ))}
        </nav>
  );
}
