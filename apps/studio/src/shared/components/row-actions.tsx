import { MoreHorizontal, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/shared/ui/button";

/** A row's actions: just an ellipsis until clicked, then the same buttons as icons only (their text becomes the tooltip). */
export function RowActions({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false),
    box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    for (const b of box.current?.querySelectorAll<HTMLElement>("button, a") ?? []) {
      const t = b.textContent?.trim();
      if (t && !b.title) b.title = t;
      if (t && !b.getAttribute("aria-label")) b.setAttribute("aria-label", t);
    }
  });
  if (!open)
    return (
      <div className="flex justify-end">
        <Button size="icon" variant="ghost" className="size-7" aria-label="Actions" title="Actions" onClick={() => setOpen(true)}>
          <MoreHorizontal />
        </Button>
      </div>
    );
  return (
    <div
      ref={box}
      className="flex items-center justify-end gap-1 motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in motion-safe:slide-in-from-right-6 [&_button:not(.text-destructive)_svg]:text-primary [&_a_svg]:text-primary [&_a]:gap-0 [&_a]:text-[0px] [&_button]:gap-0 [&_button]:text-[0px]"
    >
      {children}
      <Button size="icon" variant="ghost" className="size-7" aria-label="Hide actions" title="Hide actions" onClick={() => setOpen(false)}>
        <X />
      </Button>
    </div>
  );
}
