import { confirmAsk } from "@/shared/components/dialogs";
import { RowActions } from "@/shared/components/row-actions";
import type { PerfRun } from "@/features/performance/domain/schemas";
import { PageHeader } from "@/features/shell/ui/page-header";
import { Download, Eye, Gauge, Trash2 } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { api } from "@/shared/lib/api";
import { download } from "@/shared/lib/api";
import { Err } from "@/shared/components/bits";
import { usePerf, useDeletePerfRun } from "@/features/performance/io/hooks";
import { megabytes, changeVsPrevious } from "@/features/performance/helpers/format";
import { BenchDialog } from "@/features/performance/ui/bench-dialog";
import { Legend, Bar } from "@/features/performance/ui/phase-bars";
import { Details } from "@/features/performance/ui/run-details";

/** Performance of training runs: where the time goes live, every recorded run compared with the one before, and kernel benchmarks. */
export function Performance() {
  const { data } = usePerf();
  const [viewing, setViewing] = useState<PerfRun | null>(null),
    [bench, setBench] = useState(false);
  const del = useDeletePerfRun();
  const live = data?.live,
    rs = (data?.runs ?? []).slice().reverse();
  return (
    <div className="space-y-6">
      <PageHeader crumbs={[{ label: "Performance" }]} title="Performance" description={"Throughput of each training run, and what it was bound by."}>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => void download("perf/trace", "jabuti-trace.json")}>
            <Download /> Trace
          </Button>
          <Button onClick={() => setBench(true)}>
            <Gauge /> Benchmarks
          </Button>
        </div>
      </PageHeader>
      {live && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-primary">
              Live run<Badge variant="secondary">{live.report.verdict}</Badge>
            </CardTitle>
            <CardDescription>
              {live.tokensPerSec.toFixed(0)} tokens/s · {live.stepMs.toFixed(0)} ms/step · step {live.step}
              {live.bytes && ` · ${megabytes(live.bytes.in)} in / ${megabytes(live.bytes.out)} out`}
              {live.memory && ` · rss ${(live.memory.rss / 1e6).toFixed(0)} MB`}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <Legend />
            {live.workers?.map((w) => (
              <Bar key={String(w.id)} label={`${String(w.id)} · sent ${((Number(w["bytes.out"]) || 0) / 1e3).toFixed(0)} KB`} values={w} />
            ))}
            {live.coordinator && (
              <p className="text-sm text-muted-foreground">
                Coordinator:{" "}
                {Object.entries(live.coordinator)
                  .map(([k, x]) => `${k} ${x.sum.toFixed(0)} ms (${x.n}×)`)
                  .join(" · ")}
              </p>
            )}
          </CardContent>
        </Card>
      )}
      {rs.length === 0 && <div className="py-10 text-center text-muted-foreground">No recorded runs yet. They appear here when a training run finishes.</div>}
      {rs.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-full">Run</TableHead>
              <TableHead className="hidden xl:table-cell">Strategy</TableHead>
              <TableHead className="text-right">Workers</TableHead>
              <TableHead className="hidden text-right xl:table-cell">Steps</TableHead>
              <TableHead className="text-right">Tokens/s</TableHead>
              <TableHead className="text-right">ms/step</TableHead>
              <TableHead className="text-right">vs previous</TableHead>
              <TableHead>Bound by</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rs.map((r, i) => {
              const d = changeVsPrevious(r, rs[i + 1]);
              return (
                <TableRow key={r.at}>
                  <TableCell className="font-mono font-medium whitespace-nowrap">
                    {r.label}
                    <span className="ml-2 font-sans text-xs font-normal text-muted-foreground">{new Date(r.at).toLocaleString()}</span>
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground xl:table-cell">{r.strategy}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.workers}</TableCell>
                  <TableCell className="hidden text-right tabular-nums xl:table-cell">{r.steps}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.tokensPerSec.toFixed(0)}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.stepMs.toFixed(0)}</TableCell>
                  <TableCell className={`text-right tabular-nums ${d === null ? "text-muted-foreground" : d >= 0 ? "text-primary" : "text-destructive"}`}>
                    {d === null ? "–" : `${d >= 0 ? "+" : ""}${d.toFixed(0)}%`}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <Badge variant="outline">{r.verdict}</Badge>
                  </TableCell>
                  <TableCell className="w-px">
                    <RowActions>
                      <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setViewing(r)}>
                        <Eye /> Details
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-destructive hover:bg-destructive/15"
                        disabled={del.isPending}
                        onClick={async () => (await confirmAsk(`Delete the record of ${r.label}?`)) && del.mutate({ at: r.at })}
                      >
                        <Trash2 /> Delete
                      </Button>
                    </RowActions>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      <Err m={del} />
      <Dialog open={viewing !== null} onOpenChange={(o) => !o && setViewing(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-mono">{viewing?.label}</DialogTitle>
            <DialogDescription>{viewing && new Date(viewing.at).toLocaleString()}</DialogDescription>
          </DialogHeader>
          {viewing && <Details r={viewing} />}
        </DialogContent>
      </Dialog>
      <BenchDialog open={bench} onClose={() => setBench(false)} />
    </div>
  );
}
