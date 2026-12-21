import { useId, type ReactNode } from "react";
import type { IconName } from "@/features/shell/domain/theme";

/** Line drawings on a 24 grid. The stroke is the gradient, so one drawing takes any colours. */
const DRAW: Record<IconName, ReactNode> = {
  // a stack of discs
  dataset: (
    <>
      <path d="M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3Z" />
      <path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6" />
      <path d="M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" />
    </>
  ),
  // one input fanning out to outputs
  inference: (
    <>
      <circle cx="5" cy="12" r="2" />
      <circle cx="19" cy="5" r="2" />
      <circle cx="19" cy="12" r="2" />
      <circle cx="19" cy="19" r="2" />
      <path d="M7 12h10M6.6 10.6 17.2 6M6.6 13.4 17.2 18" />
    </>
  ),
  // a loss curve coming down
  training: (
    <>
      <path d="M3 4v16h18" />
      <path d="M6 7c3 0 3.5 9 7 9 2.4 0 3-2.5 5-2.5" />
      <circle cx="18.5" cy="13.5" r="1" />
    </>
  ),
  // a page with lines
  entries: (
    <>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
      <path d="M14 3v5h5M9 13h6M9 17h4" />
    </>
  ),
  // three streams merging into one
  mixtures: (
    <>
      <path d="M3 5h4c4 0 4 7 8 7M3 19h4c4 0 4-7 8-7M3 12h12" />
      <path d="m17 9 3 3-3 3" />
    </>
  ),
  // a cube
  models: (
    <>
      <path d="m12 3-8 4.5v9L12 21l8-4.5v-9Z" />
      <path d="m4 7.5 8 4.5 8-4.5M12 12v9" />
    </>
  ),
  // a spark and a small one
  generate: (
    <>
      <path d="M11 3c.6 4.2 2.8 6.4 7 7-4.2.6-6.4 2.8-7 7-.6-4.2-2.8-6.4-7-7 4.2-.6 6.4-2.8 7-7Z" />
      <path d="M19 17v4M17 19h4" />
    </>
  ),
  // a dumbbell
  train: <path d="M6.5 7v10M3.5 9.5v5M17.5 7v10M20.5 9.5v5M6.5 12h11" />,
  // a pencil
  annotation: (
    <>
      <path d="m4 20 1.2-4.2L17 4a2.1 2.1 0 0 1 3 3L8.2 18.8Z" />
      <path d="m14.5 6.5 3 3M12 20h8" />
    </>
  ),
  // a checklist
  evals: (
    <>
      <path d="M10 6h11M10 12h11M10 18h11" />
      <path d="m3.5 6 1.2 1.2L7 4.8M3.5 12l1.2 1.2L7 10.8M3.5 18l1.2 1.2L7 16.8" />
    </>
  ),
  // a speedometer
  performance: (
    <>
      <path d="M4.2 18a8.5 8.5 0 1 1 15.6 0" />
      <path d="m12 17 4-6" />
      <circle cx="12" cy="17" r="1" />
      <path d="M12 6.5v1.5M6.5 9l1 1M17.5 9l-1 1" />
    </>
  ),
};

/** An icon drawn in a gradient from `from` to `to`. Decorative: the name is always written next to it. */
export function ThemeIcon({ name, from, to, className = "size-4" }: { name: IconName; from: string; to: string; className?: string }) {
  const id = `ti${useId().replace(/:/g, "")}`;
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke={`url(#${id})`} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`} aria-hidden="true">
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="3" y1="3" x2="21" y2="21">
          <stop stopColor={from} />
          <stop offset="1" stopColor={to} />
        </linearGradient>
      </defs>
      {DRAW[name]}
    </svg>
  );
}
