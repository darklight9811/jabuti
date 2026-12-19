import { Link } from "@tanstack/react-router";
import { Badge } from "@/shared/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { useOperations } from "@/features/operations/io/hooks";

export function Operations() {
  const { ops, loading } = useOperations();
  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-primary">Operations</CardTitle>
          <CardDescription>Training, dataset imports and downloads that are running on the server. This page updates by itself.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {!ops.length && <p className="text-sm text-muted-foreground">{loading ? "Loading…" : "Nothing is running."}</p>}
          {ops.map((o) => (
            <div key={o.id} className="grid gap-1.5 rounded-md border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm">
                  <b>{o.name}</b>
                </span>
                <span className="flex items-center gap-2">
                  <Badge variant="secondary">{o.kind}</Badge>
                  <Link to={o.to} className="text-sm underline">
                    Open
                  </Link>
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded bg-muted">
                <div className="h-full bg-primary transition-all" style={{ width: `${Math.max(3, o.pct * 100)}%` }} />
              </div>
              <p className="text-xs text-muted-foreground">{o.detail}</p>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
