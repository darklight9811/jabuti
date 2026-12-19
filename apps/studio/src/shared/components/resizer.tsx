import { useState } from "react";

/** A width that is remembered in this browser, clamped to [min, max]. */
export function useWidth(key: string, def: number, min: number, max: number) {
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const [w, set] = useState(() => clamp(Number(localStorage.getItem(key)) || def));
  return {
    w,
    set: (n: number) => {
      const v = clamp(n);
      localStorage.setItem(key, String(v));
      set(v);
    },
    reset: () => {
      localStorage.removeItem(key);
      set(def);
    },
  };
}

/** The draggable edge between a panel and what is next to it. Drag, or focus it and use the arrow keys; double-click resets. */
export function Resizer({ width, onChange, onReset, label }: { width: number; onChange: (n: number) => void; onReset: () => void; label: string }) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      className="group hidden w-2 shrink-0 cursor-col-resize touch-none items-stretch justify-center outline-none md:flex"
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          onChange(width - 16);
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          onChange(width + 16);
        }
      }}
      onPointerDown={(e) => {
        e.preventDefault();
        const x0 = e.clientX,
          w0 = width,
          el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        document.body.style.userSelect = "none";
        const move = (m: PointerEvent) => onChange(w0 + m.clientX - x0);
        const up = () => {
          document.body.style.userSelect = "";
          el.removeEventListener("pointermove", move);
          el.removeEventListener("pointerup", up);
        };
        el.addEventListener("pointermove", move);
        el.addEventListener("pointerup", up);
      }}
    >
      <div className="w-px bg-transparent transition-colors group-hover:bg-primary/60 group-focus-visible:bg-primary group-active:bg-primary" />
    </div>
  );
}
