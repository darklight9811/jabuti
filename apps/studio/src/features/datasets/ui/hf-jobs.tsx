import { Link } from "@tanstack/react-router";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Badge } from "@/shared/ui/badge";
import { useDismissJob, useHfJobs, useRetryJob } from "@/features/datasets/io/hooks";
import { canCancel, canRetry, jobDetail } from "@/features/datasets/helpers/format";

/** Imports running or finished since the server started; the page polls while any is running. */
export function HfJobs() {
  const jobs = useHfJobs(),
    del = useDismissJob(),
    retry = useRetryJob();
  if (!jobs.data?.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-primary">Imports</CardTitle>
        <CardDescription>
          Imports keep going in the background; you can leave this page. They run one at a time, in the order you started them. A cancelled import keeps what was already copied.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {jobs.data.map((j) => (
          <div key={j.id} className="grid gap-1.5 rounded-md border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm">
                <b>{j.name}</b> <span className="text-muted-foreground">from {j.dataset}</span>
              </span>
              <span className="flex items-center gap-2">
                <Badge variant={j.state === "failed" ? "destructive" : "secondary"}>{j.state}</Badge>
                {canRetry(j) && (
                  <Button size="sm" variant="outline" className="h-7" disabled={retry.isPending} onClick={() => retry.mutate({ id: j.id })}>
                    Retry
                  </Button>
                )}
                {canCancel(j) ? (
                  <Button size="sm" variant="outline" className="h-7" disabled={del.isPending} onClick={() => del.mutate({ id: j.id })}>
                    Cancel
                  </Button>
                ) : (
                  <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => del.mutate({ id: j.id })}>
                    Dismiss
                  </Button>
                )}
              </span>
            </div>
            {j.state === "running" && (
              <div className="h-1.5 overflow-hidden rounded bg-muted">
                <div className="h-full bg-primary transition-all" style={{ width: `${Math.max(3, (j.filesDone / Math.max(1, j.filesTotal)) * 100)}%` }} />
              </div>
            )}
            <p className="text-xs text-muted-foreground">{j.state === "queued" ? "Waiting for the imports before it to finish." : jobDetail(j)}</p>
            {j.error && <p className="text-sm text-destructive">{j.error}</p>}
            {j.kind !== "model" && j.shards > 0 && j.state !== "running" && (
              <Link to="/entries/$id" params={{ id: j.name }} className="text-sm underline">
                View entries
              </Link>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
