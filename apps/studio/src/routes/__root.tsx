import { createRootRoute, HeadContent, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { AppShell } from "@/features/shell/ui/app-shell";
import { lang } from "@/shared/i18n/translate";
import css from "../styles.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [{ charSet: "utf-8" }, { name: "viewport", content: "width=device-width, initial-scale=1" }, { title: "jabuti studio" }, { name: "theme-color", content: "#02060f" }],
    links: [
      { rel: "stylesheet", href: css },
      { rel: "icon", type: "image/svg+xml", href: "/logo.svg" },
      { rel: "manifest", href: "/manifest.json" },
    ],
  }),
  // the shell always renders on the server (even with defaultSsr off); the app inside renders on the client
  shellComponent: ({ children }: { children: ReactNode }) => (
    <html lang={lang === "pt" ? "pt-BR" : lang === "zh" ? "zh-CN" : "en"} suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  ),
  component: AppShell,
});
