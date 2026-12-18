import { createRootRoute, HeadContent, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { AppShell } from "@/features/shell/ui/app-shell";
import css from "../styles.css?url";
import icon from "@/shared/components/logo.svg?url";

export const Route = createRootRoute({
  head: () => ({ meta: [{ charSet: "utf-8" }, { name: "viewport", content: "width=device-width, initial-scale=1" }, { title: "jabuti studio" }], links: [{ rel: "stylesheet", href: css }, { rel: "icon", type: "image/svg+xml", href: icon }] }),
  // the shell always renders on the server (even with defaultSsr off); the app inside renders on the client
  shellComponent: ({ children }: { children: ReactNode }) => (
    <html lang="en"><head><HeadContent /></head><body>{children}<Scripts /></body></html>
  ),
  component: AppShell,
});
