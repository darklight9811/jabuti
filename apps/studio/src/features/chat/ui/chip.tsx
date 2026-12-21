import { type } from "arktype";
import { type ReactNode } from "react";

/** A small on/off switch in the composer. */
export const Chip = ({ on, onClick, icon, children, disabled, title }: { on: boolean; onClick: () => void; icon: ReactNode; children?: ReactNode; disabled?: boolean; title?: string }) => (
  <button
    type="button"
    aria-pressed={on}
    disabled={disabled}
    title={title}
    aria-label={title}
    onClick={onClick}
    className={`flex items-center gap-1.5 rounded-full border py-1 text-xs ${children ? "px-3" : "px-2"} transition-colors disabled:cursor-not-allowed disabled:opacity-40 [&_svg]:size-3.5 ${on ? "border-primary/60 bg-primary/15 text-primary" : "text-muted-foreground hover:bg-accent"}`}
  >
    {icon}
    {children}
  </button>
);
