import { type ReactNode } from "react";

/** Something the model did before answering: one thin line, as wide as the message allows, that opens in place. */
export const Detail = ({ title, preview, children }: { title: ReactNode; preview?: string; children: ReactNode }) => (
  <details className="w-full min-w-0 text-[11px] leading-[14px] text-muted-foreground">
    <summary className="flex cursor-pointer list-none items-center gap-2 select-none hover:text-foreground [&::-webkit-details-marker]:hidden">
      <span className="shrink-0">{title}</span>
      {preview && (
        <span translate="no" className="truncate opacity-60">
          {preview.replace(/\s+/g, " ")}
        </span>
      )}
    </summary>
    <div translate="no" className="max-h-32 overflow-y-auto pl-4 whitespace-pre-wrap">
      {children}
    </div>
  </details>
);
