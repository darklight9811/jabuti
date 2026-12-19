import { type ReactNode } from "react";
import { mb } from "@/shared/lib/format";

/** Something the model did before answering: open it to see what. */
export const Detail = ({ title, children }: { title: ReactNode; children: ReactNode }) => (
  <details className="group max-w-full rounded-xl border bg-card/50 px-3 py-2 text-sm">
    <summary className="cursor-pointer text-muted-foreground select-none group-open:mb-2">{title}</summary>
    <div translate="no" className="space-y-2 text-xs whitespace-pre-wrap text-muted-foreground">
      {children}
    </div>
  </details>
);
