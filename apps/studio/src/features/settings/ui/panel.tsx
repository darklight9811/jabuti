import type { ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";

export const Panel = ({ title, note, children }: { title: string; note: string; children: ReactNode }) => (
  <Card>
    <CardHeader>
      <CardTitle className="text-primary">{title}</CardTitle>
      <CardDescription>{note}</CardDescription>
    </CardHeader>
    <CardContent className="grid gap-4">{children}</CardContent>
  </Card>
);
