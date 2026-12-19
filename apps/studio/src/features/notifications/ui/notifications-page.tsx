import { Link } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { useHfJobs, useRetryJob } from "@/features/datasets/io/hooks";
import { useClearNotices, useMarkRead, useNotifications } from "@/features/notifications/io/hooks";

export function Notifications() {
  const { data } = useNotifications(),
    read = useMarkRead(),
    clear = useClearNotices(),
    fresh = useRef<Set<string> | null>(null),
    jobs = useHfJobs(),
    retry = useRetryJob();
  // opening the page counts as viewing, but the ones that were new stay marked until you leave
  if (data && !fresh.current) fresh.current = new Set(data.items.filter((n) => !n.read).map((n) => n.id));
  useEffect(() => {
    if (data?.unread) read.mutate({});
  }, [data?.unread]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-2">
          <div>
            <CardTitle className="text-primary">Notifications</CardTitle>
            <CardDescription>Imports that finished or failed, and other problems. The last 100 are kept.</CardDescription>
          </div>
          {!!data?.items.length && (
            <Button size="sm" variant="outline" disabled={clear.isPending} onClick={() => clear.mutate({})}>
              Clear all
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="grid gap-3">
        {!data?.items.length && <p className="text-sm text-muted-foreground">{data ? "Nothing yet." : "Loading…"}</p>}
        {data?.items.map((n) => (
          <div key={n.id} className="grid gap-1 rounded-md border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm">
                <b>{n.title}</b>
              </span>
              <span className="flex items-center gap-2">
                {fresh.current?.has(n.id) && <Badge>new</Badge>}
                <Badge variant={n.level === "error" ? "destructive" : n.level === "success" ? "default" : "secondary"}>{n.level}</Badge>
                {n.job && jobs.data?.some((j) => j.id === n.job && (j.state === "failed" || j.state === "cancelled")) && (
                  <Button size="sm" variant="outline" className="h-7" disabled={retry.isPending} onClick={() => retry.mutate({ id: n.job! })}>
                    Retry
                  </Button>
                )}
                <Link to={n.to} className="text-sm underline">
                  Open
                </Link>
                <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => clear.mutate({ id: n.id })}>
                  Dismiss
                </Button>
              </span>
            </div>
            {n.detail && <p className={`text-sm ${n.level === "error" ? "text-destructive" : "text-muted-foreground"}`}>{n.detail}</p>}
            <p className="text-xs text-muted-foreground">{new Date(n.at).toLocaleString()}</p>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
