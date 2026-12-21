import { WebMcpBridge } from "@/features/webmcp/ui/bridge";
import { queryClient } from "@/shared/lib/query";
import { QueryClientProvider } from "@tanstack/react-query";
import { Outlet, useRouterState } from "@tanstack/react-router";
import { Menu, X } from "lucide-react";
import { useState } from "react";
import { CHAT_RAIL, NAV_FOLDED, setFlag, useFlag } from "@/shared/lib/flag";
import { Resizer, useWidth } from "@/shared/components/resizer";
import { getServerUrl } from "@/shared/lib/server-url";
import { Logo } from "@/shared/components/logo";
import { Sidebar } from "@/features/shell/ui/sidebar";
import { themeOf, themeVars } from "@/features/shell/domain/theme";
import { Onboarding } from "@/features/onboarding/ui/onboarding";
import { AuthGate } from "@/features/auth/ui/gate";

/** The frame of every page: sidebar, content, and the onboarding gate until a model server is chosen. */
export function AppShell() {
  const [menu, setMenu] = useState(false),
    nav = useWidth("jabuti-nav-w", 224, 160, 360),
    folded = useFlag(NAV_FOLDED) === "1",
    path = useRouterState({ select: (s) => s.location.pathname });
  const fold = (v: boolean) => {
    setFlag(NAV_FOLDED, v ? "1" : "0");
    if (!v && path.startsWith("/chat")) setFlag(CHAT_RAIL, "off"); // one sidebar at a time in the chat
  };
  const theme = themeOf(path);
  return (
    <QueryClientProvider client={queryClient}>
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
            {!folded && <Sidebar open={menu} onNavigate={() => setMenu(false)} width={nav.w} onFold={() => fold(true)} />}
            {!folded && <Resizer width={nav.w} onChange={nav.set} onReset={nav.reset} label="Resize the sidebar" />}
            <main style={themeVars(theme)} className={`${menu ? "hidden md:block" : ""} ${folded ? "md:pl-16" : ""} relative min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-8 md:py-6`}>
              {folded && (
                <button
                  title="Show the sidebar"
                  aria-label="Show the sidebar"
                  onClick={() => fold(false)}
                  className="fixed top-6 left-4 z-20 hidden size-10 place-items-center rounded-lg bg-primary shadow-md hover:bg-primary/90 md:grid"
                >
                  <span aria-hidden className="block size-5 bg-primary-foreground [mask:url(/logo.svg)_center/contain_no-repeat]" />
                </button>
              )}
              <Outlet />
            </main>
          </div>
        </AuthGate>
      )}
    </QueryClientProvider>
  );
}
