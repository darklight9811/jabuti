import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { createRootRoute, HeadContent, Link, Outlet, Scripts, useNavigate } from "@tanstack/react-router";
import { MessageSquare, Menu, Plus, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Resizer, useWidth } from "@/components/resizer";
import { queryClient, stateQuery } from "../lib/db";
import { getServerUrl } from "../lib/server-url";
import { registerWebMcp } from "../lib/webmcp";
import { Onboarding } from "./onboarding";
import css from "../styles.css?url";

const groups = [
  ["", [["/", "Home"]]],
  ["Dataset", [["/entries", "Entries"], ["/mixtures", "Mixtures"]]],
  ["Inference", [["/models", "Models"], ["/generate", "Generate"]]],
  ["Training", [["/training", "Training"], ["/annotation", "Annotation"], ["/evals", "Evaluation"], ["/performance", "Performance"]]],
  ["Config", [["/settings", "Settings"], ["/tokenizers", "Tokenizers"]]], // other pages are being reworked one by one and added back here
] as const;
export const Route = createRootRoute({
  head: () => ({ meta: [{ charSet: "utf-8" }, { name: "viewport", content: "width=device-width, initial-scale=1" }, { title: "jabuti studio" }], links: [{ rel: "stylesheet", href: css }] }),
  // the shell always renders on the server (even with defaultSsr off); the app inside renders on the client
  shellComponent: ({ children }: { children: ReactNode }) => (
    <html lang="en"><head><HeadContent /></head><body>{children}<Scripts /></body></html>
  ),
  component: Shell,
});

/** First thing in the sidebar. Off until there is a model to talk to. */
function ChatButton() {
  const { data } = useQuery(stateQuery());
  const can = !!data && data.runs.length + data.bases.length + data.adapters.length > 0;
  const cls = "flex w-full items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium";
  return can
    ? <Link to="/chat" className={`${cls} bg-primary text-primary-foreground hover:bg-primary/90 [&.active]:ring-2 [&.active]:ring-ring`}><MessageSquare className="size-4" /> Chat</Link>
    : <span aria-disabled="true" title="Train or import a model first" className={`${cls} cursor-not-allowed bg-muted text-muted-foreground opacity-60`}><MessageSquare className="size-4" /> Chat</span>;
}

function Shell() {
  const [menu, setMenu] = useState(false), nav = useWidth("jabuti-nav-w", 224, 160, 360);
  const go = useNavigate();
  useEffect(() => registerWebMcp((to) => void go({ to })), [go]); // the studio's features as WebMCP tools for a browser agent
  return (
    <QueryClientProvider client={queryClient}>
      {!getServerUrl() ? <main className="p-6"><Onboarding /></main> : <div className="flex h-screen flex-col md:flex-row">
        <div className="flex items-center justify-between border-b bg-card px-4 py-2 md:hidden">
          <span className="font-semibold text-primary">🐢 jabuti</span>
          <button aria-label="Menu" className="rounded-md p-2 hover:bg-accent" onClick={() => setMenu((m) => !m)}>{menu ? <X className="size-5" /> : <Menu className="size-5" />}</button>
        </div>
        <nav onClick={() => setMenu(false)} className={`${menu ? "block" : "hidden"} min-h-0 flex-1 overflow-y-auto border-r bg-card p-4 md:block md:w-[var(--nav)] md:flex-none md:shrink-0`} style={{ "--nav": `${nav.w}px` } as React.CSSProperties}>
          <h1 className="mb-3 hidden text-lg font-semibold text-primary md:block">🐢 jabuti</h1>
          <div className="mb-2"><ChatButton /></div>
          {groups.map(([group, links]) => (
            <div key={group}>
              {group && <h3 className="mx-3 mt-4 mb-1 text-[11px] font-medium tracking-widest text-muted-foreground uppercase">{group}</h3>}
              {links.map(([to, label]) => {
                const link = <Link key={to} to={to} activeOptions={{ exact: to !== "/entries" }} className={`block rounded-md px-3 py-2 text-sm hover:bg-accent ${to === "/entries" ? "flex-1" : ""}`} activeProps={{ className: "bg-accent font-medium" }}>{label}</Link>;
                return to === "/entries" ? <div key={to} className="flex items-center rounded-md hover:bg-accent">{link}<Link to="/datasets" title="Import a dataset" className="shrink-0 rounded-md p-2 hover:bg-primary/20"><Plus className="size-4" /></Link></div> : link;
              })}
            </div>
          ))}
        </nav>
        <Resizer width={nav.w} onChange={nav.set} onReset={nav.reset} label="Resize the sidebar" />
        <main className={`${menu ? "hidden md:block" : ""} min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-8 md:py-6`}><Outlet /></main>
      </div>}
    </QueryClientProvider>
  );
}
