import { MoreHorizontal, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/shared/ui/button";

/** One hue per action, in order; deleting stays red. */
const HUES =
  "[&>:nth-child(6n+1)_svg]:text-sky-400 [&>:nth-child(6n+2)_svg]:text-amber-400 [&>:nth-child(6n+3)_svg]:text-emerald-400 [&>:nth-child(6n+4)_svg]:text-violet-400 [&>:nth-child(6n+5)_svg]:text-pink-400 [&>:nth-child(6n)_svg]:text-orange-400 [&>.text-destructive_svg]:text-destructive!";

/** A row's actions: just an ellipsis until clicked, then the same buttons as icons only (their text becomes the tooltip). */
export function RowActions({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false),
    [leaving, setLeaving] = useState(false),
    box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    for (const b of box.current?.querySelectorAll<HTMLElement>("button, a") ?? []) {
      const t = b.textContent?.trim();
      if (t && !b.title) b.title = t;
      if (t && !b.getAttribute("aria-label")) b.setAttribute("aria-label", t);
    }
  });
  /** Slide out, then take the buttons away. */
  const close = () => {
    setLeaving(true);
    setTimeout(() => (setOpen(false), setLeaving(false)), 150);
  };
  useEffect(() => {
    if (!open || leaving) return;
    const away = (e: PointerEvent) => {
      // a dialog or menu opened from an action lives outside the row: while one is up, clicks belong to it
      if (box.current?.contains(e.target as Node) || document.querySelector('[role="dialog"], [role="menu"], [role="alertdialog"]')) return;
      close();
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [open, leaving]);
  const shown = open || leaving;
  return (
    // the ellipsis keeps the cell's width; the buttons lie over the cells to its left, so opening them moves nothing
    <div className="relative flex h-7 justify-end">
      <Button size="icon" variant="ghost" className={`size-7 ${shown ? "invisible" : ""}`} aria-label="Actions" title="Actions" onClick={() => setOpen(true)}>
        <MoreHorizontal />
      </Button>
      {shown && (
        // this box clips the slide, so the table never grows a scrollbar while it runs
        <div className="absolute inset-y-0 right-0 z-10 overflow-hidden rounded-md bg-background shadow-lg ring-1 ring-border">
          <div
            ref={box}
            className={`flex h-full items-center justify-end gap-1 px-0.5 ${leaving ? "motion-safe:animate-out motion-safe:duration-150 motion-safe:fade-out motion-safe:slide-out-to-right-6 motion-safe:fill-mode-forwards" : "motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in motion-safe:slide-in-from-right-6"} [&_a]:gap-0 [&_a]:text-[0px] [&_button]:gap-0 [&_button]:text-[0px] ${HUES}`}
          >
            {children}
            <Button size="icon" variant="ghost" className="size-7" aria-label="Hide actions" title="Hide actions" onClick={close}>
              <X />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
