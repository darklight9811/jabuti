import { Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";

/** A mutation's error, or a spinner while it runs. */
export const Err = ({ m }: { m: { error: Error | null; isPending?: boolean } }) =>
  m.error ? <span className="text-sm text-destructive">{m.error.message}</span> : m.isPending ? <Loader2 className="size-4 animate-spin text-muted-foreground" /> : null;
export const Json = ({ data }: { data: unknown }) => (data === undefined ? null : <pre>{JSON.stringify(data, null, 1)}</pre>);
export const Sec = ({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) => (
  <Card className="my-4">
    <CardHeader>
      <CardTitle className="text-primary">{title}</CardTitle>
      {note && <CardDescription>{note}</CardDescription>}
    </CardHeader>
    <CardContent>{children}</CardContent>
  </Card>
);
export const Lbl = ({ t, children }: { t: string; children: ReactNode }) => (
  <label className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
    {t} {children}
  </label>
);

/** A dashed box for "nothing here yet". */
export const Empty = ({ children }: { children: ReactNode }) => <div className="rounded-lg border border-dashed py-10 text-center text-muted-foreground">{children}</div>;
