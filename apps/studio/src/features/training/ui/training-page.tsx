import { NewRun } from "@/features/training/ui/new-run-dialog";
import { fileSize } from "@/features/training/helpers/format";
import { PageHeader } from "@/features/shell/ui/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { Plus, Square, Trash2 } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { Err } from "@/shared/components/bits";
import { LineChart } from "@/shared/components/charts";
import { Runs } from "@/features/training/domain/schemas";
import { useJob, useRuns, useStopTraining, useDeleteRun } from "@/features/training/io/hooks";
import { GossipSwarm } from "@/features/gossip/ui/gossip-swarm";

/** Training: the run in progress, the finished runs, and a form to start a new one. */
export function Training() {
  const { data: job } = useJob();
  const runs = useRuns(!!job && !job.done);
  const [starting, setStarting] = useState(false);
  const stop = useStopTraining(), del = useDeleteRun();
  const running = !!job && !job.done;
  return (
    <div className="space-y-6">
      <PageHeader crumbs={[{ label: "Training" }]} title="Training" description={"Train a model on a mixture and keep the finished runs, or try decentralized training with a gossip swarm."}>
        <Button disabled={running} title={running ? "A run is already in progress" : undefined} onClick={() => setStarting(true)}><Plus /> New run</Button>
      </PageHeader>
      <Tabs defaultValue="runs">
        <TabsList><TabsTrigger value="runs">Runs</TabsTrigger><TabsTrigger value="gossip">Gossip swarm</TabsTrigger></TabsList>
        <TabsContent value="runs" className="space-y-6">
      {job && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-primary">{running ? "Run in progress" : "Last run finished"}<Badge variant={running ? "default" : "secondary"}>{running ? "running" : "done"}</Badge></CardTitle>
              {running && <Button size="sm" variant="destructive" disabled={stop.isPending} onClick={() => stop.mutate({})}><Square /> Stop</Button>}
            </div>
            <CardDescription>Step {job.step}/{job.steps} · {job.workers} workers · {job.strategy} · loss {job.history.at(-1)?.toFixed(3) ?? "–"}{running && job.port && <> · external workers: <code>bun packages/server/src/cli.ts worker --url http://HOST:{job.port}</code></>}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${Math.min(100, (job.step / Math.max(1, job.steps)) * 100)}%` }} /></div>
            <LineChart values={job.history} label="loss" />
            <Err m={stop} />
          </CardContent>
        </Card>
      )}
      {runs.error && <p className="text-sm text-destructive">{runs.error.message}</p>}
      {runs.data?.length === 0 && <div className="rounded-lg border border-dashed py-10 text-center text-muted-foreground">No finished runs yet.</div>}
      {!!runs.data?.length && (
        <section className="grid gap-2"><h2 className="text-sm font-semibold">Finished runs <span className="font-normal text-muted-foreground">({runs.data.length})</span></h2>
        <Table>
          <TableHeader><TableRow><TableHead className="w-full">Run</TableHead><TableHead>Type</TableHead><TableHead className="text-right">Size</TableHead><TableHead>Finished</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>{runs.data.map((r) => (
            <TableRow key={r.kind + r.name}>
              <TableCell className="font-mono font-medium">{r.name}</TableCell>
              <TableCell><Badge variant={r.kind === "adapter" ? "outline" : "secondary"}>{r.kind === "adapter" ? "LoRA adapter" : "checkpoint"}</Badge></TableCell>
              <TableCell className="text-right whitespace-nowrap text-muted-foreground tabular-nums">{fileSize(r.bytes)}</TableCell>
              <TableCell className="whitespace-nowrap text-muted-foreground">{new Date(r.at).toLocaleString()}</TableCell>
              <TableCell className="w-px"><Button size="sm" variant="ghost" className="h-7 px-2 text-destructive hover:bg-destructive/15" disabled={del.isPending} onClick={() => confirm(`Delete ${r.name}? The file is removed from the server.`) && del.mutate({ name: r.name, kind: r.kind })}><Trash2 /> Delete</Button></TableCell>
            </TableRow>
          ))}</TableBody>
        </Table></section>
      )}
      <Err m={del} />
        </TabsContent>
        <TabsContent value="gossip"><GossipSwarm /></TabsContent>
      </Tabs>
      <NewRun open={starting} onClose={() => setStarting(false)} />
    </div>
  );
}
