import { Link } from "@tanstack/react-router";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Badge } from "@/shared/ui/badge";
import { useDismissJob, useHfJobs } from "@/features/datasets/io/hooks";
import { gb } from "@/features/datasets/helpers/format";

/** Imports running or finished since the server started; the page polls while any is running. */
export function HfJobs() {
  const jobs = useHfJobs(), del = useDismissJob();
  if (!jobs.data?.length) return null;
  return (
    <Card>
      <CardHeader><CardTitle className="text-primary">Imports</CardTitle><CardDescription>Copying keeps going in the background; you can leave this page. Imports run one at a time, in the order you started them. A cancelled import keeps what was already copied.</CardDescription></CardHeader>
      <CardContent className="grid gap-3">
        {jobs.data.map((j) => (
          <div key={j.id} className="grid gap-1.5 rounded-md border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm"><b>{j.name}</b> <span className="text-muted-foreground">from {j.dataset}</span></span>
              <span className="flex items-center gap-2">
                <Badge variant={j.state === "failed" ? "destructive" : "secondary"}>{j.state}</Badge>
                {j.state === "running" || j.state === "queued" ? <Button size="sm" variant="outline" className="h-7" disabled={del.isPending} onClick={() => del.mutate({ id: j.id })}>Cancel</Button> : <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => del.mutate({ id: j.id })}>Dismiss</Button>}
              </span>
            </div>
            {j.state === "running" && <div className="h-1.5 overflow-hidden rounded bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${Math.max(3, (j.filesDone / Math.max(1, j.filesTotal)) * 100)}%` }} /></div>}
            {j.state === "queued" ? <p className="text-xs text-muted-foreground">Waiting for the imports before it to finish.</p> : <p className="text-xs text-muted-foreground">{j.rows.toLocaleString()} rows · {j.shards} file(s) · {gb(j.bytes)} written · source file {Math.min(j.filesTotal, j.filesDone + (j.state === "running" ? 1 : 0))} of {j.filesTotal}{j.column && ` · column ${j.column}`}</p>}
            {j.error && <p className="text-sm text-destructive">{j.error}</p>}
            {j.shards > 0 && j.state !== "running" && <Link to="/entries/$id" params={{ id: j.name }} className="text-sm underline">View entries</Link>}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
