import type { ReactNode } from "react";
import { Label } from "@/shared/ui/label";

/** A labelled form control with an optional hint under it. */
export const Field = ({ label, hint, className, children }: { label: string; hint?: string; className?: string; children: ReactNode }) => (
  <div className={`grid gap-1.5 ${className ?? ""}`}>
    <Label>{label}</Label>
    {children}
    {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
  </div>
);
