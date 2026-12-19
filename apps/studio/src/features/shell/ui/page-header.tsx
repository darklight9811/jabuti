import type { ReactNode } from "react";
import { DocsButton } from "@/features/shell/ui/docs-button";
import { Breadcrumb } from "@/shared/ui/breadcrumb";

type Crumb = { label: string; to?: string };

/** Top of every page. Trail, title and description sit tight together (one group); the actions stand apart on the right, and a rule separates the header from the content. */
export function PageHeader({ crumbs, title, description, children }: { crumbs: Crumb[]; title: ReactNode; description?: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4 border-b pb-5">
      <div className="grid min-w-0 gap-1.5">
        <Breadcrumb items={crumbs} />
        <h1 className="text-3xl font-bold">{title}</h1>
        {description && <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">{description}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {children}
        <DocsButton />
      </div>
    </header>
  );
}
