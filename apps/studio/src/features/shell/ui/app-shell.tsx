import { Dialogs } from "@/shared/components/dialogs";
import { WebMcpBridge } from "@/features/webmcp/ui/bridge";
import { queryClient } from "@/shared/lib/query";
import { QueryClientProvider } from "@tanstack/react-query";
import { Outlet, useRouterState } from "@tanstack/react-router";
import { Menu, X } from "lucide-react";
import { useEffect, useState } from "react";
import { CHAT_RAIL, NAV_FOLDED, setFlag, useFlag } from "@/shared/lib/flag";
import { Resizer, useWidth } from "@/shared/components/resizer";
import { getServerUrl } from "@/shared/lib/server-url";
import { Logo } from "@/shared/components/logo";
import { IconRail, Sidebar } from "@/features/shell/ui/sidebar";
import { pushRecent } from "@/shared/lib/recent";
import { CATEGORIES, themeOf, themeVars } from "@/features/shell/domain/theme";
import { Onboarding } from "@/features/onboarding/ui/onboarding";
import { AuthGate } from "@/features/auth/ui/gate";

const RAIL = 64,
  FOLD_BELOW = 110;

/** The frame of every page: sidebar, content, and the onboarding gate until a model server is chosen. */
export function AppShell() {
  const [menu, setMenu] = useState(false),
    nav = useWidth("jabuti-nav-w", 224, 160, 360),
    folded = useFlag(NAV_FOLDED) === "1",
    path = useRouterState({ select: (s) => s.location.pathname }),
    bare = path === "/services"; // the launcher has no sidebar of its own
  const fold = (v: boolean) => {
    setFlag(NAV_FOLDED, v ? "1" : "0");
    if (!v && path.startsWith("/chat")) setFlag(CHAT_RAIL, "off"); // one sidebar at a time in the chat
  };
  const theme = themeOf(path);
  useEffect(() => {
    const s = CATEGORIES.flatMap((c) => c.services).find((x) => path === x.path || path.startsWith(`${x.path}/`));
    if (s) pushRecent(s.path);
  }, [path]);
  return (
    <QueryClientProvider client={queryClient}>
      <Dialogs />
      {!getServerUrl() ? (
        <main className="p-6">
          <Onboarding />
        </main>
      ) : (
        <AuthGate>
          <WebMcpBridge />
          <div className="flex h-screen flex-col md:flex-row">
            <div className="flex items-center justify-between border-b px-4 py-2 md:hidden">
              <span className="flex items-center gap-2 font-semibold text-primary">
                <Logo /> jabuti
              </span>
              <button aria-label="Menu" className="rounded-md p-2 hover:bg-accent" onClick={() => setMenu((m) => !m)}>
                {menu ? <X className="size-5" /> : <Menu className="size-5" />}
              </button>
            </div>
            {folded && !bare && <IconRail onExpand={() => fold(false)} />}
            <Sidebar open={menu} onNavigate={() => setMenu(false)} width={nav.w} onFold={() => fold(true)} folded={folded || bare} />
            {!bare && (
              <Resizer
                width={folded ? RAIL : nav.w}
                onChange={(raw) => {
                  // dragging the edge past the sidebar's minimum folds it to the icon column; dragging it back out opens it again
                  if (raw < FOLD_BELOW) return folded || fold(true);
                  if (folded) fold(false);
                  nav.set(raw);
                }}
                onReset={() => {
                  if (folded) fold(false);
                  nav.reset();
                }}
                label="Resize the sidebar"
              />
            )}
            <main style={themeVars(theme)} className={`${menu ? "hidden md:block" : ""} min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-8 md:py-6`}>
              <div key={path} className="h-full animate-in duration-300 fade-in-0 slide-in-from-bottom-1 motion-reduce:animate-none">
                <Outlet />
              </div>
            </main>
          </div>
        </AuthGate>
      )}
    </QueryClientProvider>
  );
}
