import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { Fragment } from "react";

/** Breadcrumb trail: items with `to` are links, the last one is the current page. */
export function Breadcrumb({ items }: { items: { label: string; to?: string; params?: Record<string, string> }[] }) {
  return (
    <nav aria-label="breadcrumb" className="mb-2 flex items-center gap-1 text-sm text-muted-foreground">
      {items.map((it, i) => (
        <Fragment key={i}>
          {i > 0 && <ChevronRight className="size-3.5" />}
          {it.to ? (
            <Link to={it.to} params={it.params} className="hover:text-foreground hover:underline">
              {it.label}
            </Link>
          ) : (
            <span aria-current="page" className="text-foreground">
              {it.label}
            </span>
          )}
        </Fragment>
      ))}
    </nav>
  );
}
