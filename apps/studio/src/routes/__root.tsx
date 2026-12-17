import { QueryClientProvider } from "@tanstack/react-query";
import { createRootRoute, HeadContent, Link, Outlet, Scripts } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { queryClient } from "../lib/db";
import css from "../styles.css?url";

const nav = [
  ["/", "Overview"], ["/data", "Data"], ["/tokenizers", "Tokenizers"], ["/training", "Training"], ["/evals", "Evaluation"], ["/performance", "Performance"], ["/generate", "Generate"],
  ["/models", "Models & chunks"], ["/network", "Network"], ["/gossip", "Gossip swarm"], ["/trust", "Trust & ledger"],
  ["/identity", "Identity"], ["/governance", "Governance"], ["/annotation", "Annotation"], ["/drills", "Abuse drills"],
] as const;

/** Session token for servers started with auth (`login --key <file>` prints one). */
function Token() {
  const [t, setT] = useState(() => (typeof sessionStorage === "undefined" ? "" : (sessionStorage.getItem("jabuti-token") ?? "")));
  return <input placeholder="session token (auth)" value={t} style={{ width: "100%", boxSizing: "border-box", marginTop: 12 }} onChange={(e) => { setT(e.target.value); sessionStorage.setItem("jabuti-token", e.target.value.trim()); queryClient.invalidateQueries(); }} />;
}

export const Route = createRootRoute({
  head: () => ({ meta: [{ charSet: "utf-8" }, { name: "viewport", content: "width=device-width, initial-scale=1" }, { title: "jabuti studio" }], links: [{ rel: "stylesheet", href: css }] }),
  // the shell always renders on the server (even with defaultSsr off); the app inside renders on the client
  shellComponent: ({ children }: { children: ReactNode }) => (
    <html lang="en"><head><HeadContent /></head><body>{children}<Scripts /></body></html>
  ),
  component: () => (
    <QueryClientProvider client={queryClient}>
      <div className="app">
        <nav className="side">
          <h1>🐢 jabuti</h1>
          {nav.map(([to, label]) => <Link key={to} to={to} activeOptions={{ exact: true }} activeProps={{ className: "active" }}>{label}</Link>)}
          <Token />
        </nav>
        <main className="content"><Outlet /></main>
      </div>
    </QueryClientProvider>
  ),
});
