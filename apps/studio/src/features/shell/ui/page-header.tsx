import type { ReactNode } from "react";
import { DocsButton } from "@/features/shell/ui/docs-button";
import { Breadcrumb } from "@/shared/ui/breadcrumb";
import { useRouterState } from "@tanstack/react-router";
import { themeOf } from "@/features/shell/domain/theme";
import { ThemeIcon } from "@/shared/components/theme-icon";

type Crumb = { label: string; to?: string };

/** Top of every page. Trail, title and description sit tight together (one group); the actions stand apart on the right, and a rule separates the header from the content. */
export function PageHeader({ crumbs, title, description, children }: { crumbs: Crumb[]; title: ReactNode; description?: ReactNode; children?: ReactNode }) {
  const theme = themeOf(useRouterState({ select: (s) => s.location.pathname })),
    s = theme?.service;
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="flex min-w-0 items-end gap-4">
        {s && (
          <span className="mb-1 grid size-10 shrink-0 place-items-center">
            <ThemeIcon name={s.icon} from={s.a} to={s.b} className="size-9" />
          </span>
        )}
        <div className="grid min-w-0 gap-1.5">
          {crumbs.length > 0 && <Breadcrumb items={crumbs[0]?.label === "Services" || crumbs[0]?.label === "Home" ? crumbs : [{ label: "Services", to: "/services" }, ...crumbs]} />}
          <h1 className="text-3xl font-bold">{title}</h1>
          {description && <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">{description}</p>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {children}
        <DocsButton />
      </div>
    </header>
  );
}
