import { type ReactNode } from "react";
import { Card, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";

export const Stat = ({ t, v }: { t: string; v: ReactNode }) => (
  <Card>
    <CardHeader className="pb-1">
      <CardDescription className="text-xs tracking-wide uppercase">{t}</CardDescription>
      <CardTitle className="text-2xl font-bold tabular-nums">{v}</CardTitle>
    </CardHeader>
  </Card>
);
