import { type ReactNode } from "react";
import { Label } from "@/shared/ui/label";

export const Field = ({ label, children, className }: { label: string; children: ReactNode; className?: string }) => (
  <div className={`grid gap-1.5 ${className ?? ""}`}>
    <Label>{label}</Label>
    {children}
  </div>
);
