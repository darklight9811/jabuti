import { Link } from "@tanstack/react-router";
import { confirmAsk } from "@/shared/components/dialogs";
import { RowActions } from "@/shared/components/row-actions";
import { SelectCell, SelectHead, SelectionBar, useSelection } from "@/shared/components/selection";
import { fileSize } from "@/features/training/helpers/format";
import { PageHeader } from "@/features/shell/ui/page-header";
import { LineChart, Loader2, LogOut, Pause, Play, Plus, Square, Trash2, TriangleAlert, Users } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Input } from "@/shared/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { Err } from "@/shared/components/bits";
import { MultiLine, palette } from "@/shared/components/charts";
import { Job } from "@/features/training/domain/schemas";
import { getServerUrl } from "@/shared/lib/server-url";
import { LossReport } from "@/features/training/ui/loss-report";
import { useJob, useRuns, useStopTraining, useDeleteRun, useJoined, useLeaveRun, usePaused, usePauseTraining, useResumeTraining, useDiscardPaused } from "@/features/training/io/hooks";
import { JoinRun } from "@/features/training/ui/join-run";
import { ShareRun } from "@/features/training/ui/share-run";

/** Training: the run this server hosts, the one it joined, the finished runs, and the ways to start or join one. */
export function Training() {
  const { data: job } = useJob();
  const runs = useRuns(!!job && !job.done);
  const { data: joined } = useJoined();
  const [joining, setJoining] = useState(false),
    [report, setReport] = useState<string | null>(null);
  const stop = useStopTraining(),
    del = useDeleteRun(),
    leave = useLeaveRun(),
    pause = usePauseTraining(),
    resume = useResumeTraining(),
    discard = useDiscardPaused();
  const { data: paused } = usePaused();
  const pausedSel = useSelection((paused ?? []).map((r) => r.id)),
    runSel = useSelection((runs.data ?? []).map((r) => `${r.kind}:${r.name}`));
  const url = getServerUrl(),
    local = /\/\/(localhost|127\.0\.0\.1)\b/.test(url);
  const running = !!job && !job.done;
  return (
    <div className="space-y-6">
      <PageHeader crumbs={[{ label: "Training" }]} title="Training" description="Train a model on a mixture, alone or together with other machines, and keep the finished runs.">
        <Button variant="outline" disabled={!!joined} title={joined ? "Leave the joined run first" : undefined} onClick={() => setJoining(true)}>
          <Users /> Join run
        </Button>
        <Button asChild={!running} disabled={running} title={running ? "A run is already in progress" : undefined}>
          {running ? (
            <>
              <Plus /> New run
            </>
          ) : (
            <Link to="/training/new">
              <Plus /> New run
            </Link>
          )}
        </Button>
      </PageHeader>
      {joined && (
        <RunCard
          job={joined.job}
          title={`Joined run at ${joined.url}`}
          action={
            <Button size="sm" variant="outline" disabled={leave.isPending} onClick={() => leave.mutate({})}>
              <LogOut /> Leave
            </Button>
          }
          note={
            <>
              {joined.alive} of {joined.workers} of your workers running{!joined.job && " · the host is not reporting a run"}
            </>
          }
        >
          <Err m={leave} />
        </RunCard>
      )}
      {job && (
        <RunCard
          job={job}
          title={running ? "Run in progress" : "Last run finished"}
          action={
            running && (
              <div className="flex gap-2">
                <ShareRun />
                <Button size="sm" disabled={pause.isPending} title="Saves the run and frees the GPU. Resume it whenever you like." onClick={() => pause.mutate({})}>
                  <Pause /> Pause
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={stop.isPending}
                  onClick={async () => (await confirmAsk("Stop and throw away this run's progress? To continue later, use Pause instead.")) && stop.mutate({})}
                >
                  <Square /> Stop
                </Button>
              </div>
            )
          }
          note={
            running && (
              <>
                others can join with <code>{url}</code>
                {local && " (for other machines, start the server with HOST=0.0.0.0)"}. They need the join key: the Share button copies both
              </>
            )
          }
        >
          {running && job.level && (
            <label className="flex items-center gap-2 text-sm">
              <Input type="checkbox" checked={!!job.pauseAtLevelEnd} onChange={(e) => pause.mutate({ atLevelEnd: e.target.checked })} />
              Pause when level {job.level.level} ends
            </label>
          )}
          <Err m={stop} />
          <Err m={pause} />
        </RunCard>
      )}
      {!!paused?.length && (
        <section className="grid gap-2">
          <h2 className="text-sm font-semibold">
            Paused runs <span className="font-normal text-muted-foreground">({paused.length})</span>
          </h2>
          <p className="text-sm text-muted-foreground">Saved to disk. A run also lands here if the server or the computer is turned off, at its last save (every level and every 10 minutes).</p>
          <SelectionBar sel={pausedSel} what="paused runs" warn="Their progress is deleted." remove={(id) => discard.mutateAsync({ id })} />
          <Table>
            <TableHeader>
              <TableRow>
                <SelectHead sel={pausedSel} />
                <TableHead className="w-full">Run</TableHead>
                <TableHead>Progress</TableHead>
                <TableHead className="text-right">Size</TableHead>
                <TableHead>Saved</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {paused.map((r) => (
                <TableRow key={r.id}>
                  <SelectCell sel={pausedSel} id={r.id} />
                  <TableCell className="font-mono font-medium">{r.name}</TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">
                    {r.levelSteps ? `Level ${Math.floor(r.step / r.levelSteps) + 1} of ${Math.ceil(r.steps / r.levelSteps)} · ` : ""}step {r.step}/{r.steps}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap text-muted-foreground tabular-nums">{fileSize(r.bytes)}</TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{new Date(r.savedAt).toLocaleString()}</TableCell>
                  <TableCell className="w-px whitespace-nowrap">
                    <RowActions>
                      <Button
                        size="sm"
                        className="h-7 px-2"
                        disabled={running || resume.isPending}
                        title={running ? "Pause the run in progress first" : undefined}
                        onClick={() => resume.mutate({ id: r.id })}
                      >
                        <Play /> Resume
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-destructive hover:bg-destructive/15"
                        disabled={discard.isPending}
                        onClick={async () => (await confirmAsk(`Discard the paused run ${r.name}? Its progress is deleted.`)) && discard.mutate({ id: r.id })}
                      >
                        <Trash2 /> Discard
                      </Button>
                    </RowActions>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Err m={resume} />
          <Err m={discard} />
        </section>
      )}
      {runs.error && <p className="text-sm text-destructive">{runs.error.message}</p>}
      {runs.data?.length === 0 && <div className="py-10 text-center text-muted-foreground">No finished runs yet.</div>}
      {!!runs.data?.length && (
        <section className="grid gap-2">
          <h2 className="text-sm font-semibold">
            Finished runs <span className="font-normal text-muted-foreground">({runs.data.length})</span>
          </h2>
          <SelectionBar
            sel={runSel}
            what="runs"
            warn="The files are removed from the server."
            remove={(k) => del.mutateAsync({ kind: k.split(":")[0]!, name: k.slice(k.indexOf(":") + 1) } as never)}
          />
          <Table>
            <TableHeader>
              <TableRow>
                <SelectHead sel={runSel} />
                <TableHead className="w-full">Run</TableHead>
                <TableHead>Type</TableHead>
                <TableHead className="text-right">Size</TableHead>
                <TableHead>Finished</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.data.map((r) => (
                <TableRow key={r.kind + r.name}>
                  <SelectCell sel={runSel} id={`${r.kind}:${r.name}`} />
                  <TableCell className="font-mono font-medium">{r.name}</TableCell>
                  <TableCell>
                    <Badge variant={r.kind === "adapter" ? "outline" : "secondary"}>{r.kind === "adapter" ? "LoRA adapter" : "checkpoint"}</Badge>
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap text-muted-foreground tabular-nums">{fileSize(r.bytes)}</TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{new Date(r.at).toLocaleString()}</TableCell>
                  <TableCell className="w-px whitespace-nowrap">
                    <RowActions>
                      <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setReport(r.name)}>
                        <LineChart /> Loss report
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-destructive hover:bg-destructive/15"
                        disabled={del.isPending}
                        onClick={async () => (await confirmAsk(`Delete ${r.name}? The file is removed from the server.`)) && del.mutate({ name: r.name, kind: r.kind })}
                      >
                        <Trash2 /> Delete
                      </Button>
                    </RowActions>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}
      <Err m={del} />
      <JoinRun open={joining} onClose={() => setJoining(false)} />
      {report && <LossReport name={report} onClose={() => setReport(null)} />}
    </div>
  );
}

/** Progress of a run, hosted here or joined; `job` is null while a joined host has nothing to report. */
function RunCard({ job, title, action, note, children }: { job: typeof Job.infer; title: string; action?: ReactNode; note?: ReactNode; children?: ReactNode }) {
  const running = !!job && !job.done;
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-primary">
            {title}
            {job && <Badge variant={running ? "default" : "secondary"}>{running ? "running" : "done"}</Badge>}
          </CardTitle>
          {action}
        </div>
        <CardDescription>
          {job && (
            <>
              {job.level && `Level ${job.level.level} of ${job.level.levels} (about an hour each) · `}
              Step {job.step}/{job.steps} · {job.workers} workers · {job.strategy} · loss {job.history.at(-1)?.toFixed(3) ?? "–"}
              {note && " · "}
            </>
          )}
          {note}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {job && (
          <>
            {running && job.phase && (
              <p role="status" className={`flex items-center gap-2 text-sm ${job.stalled ? "text-destructive" : "text-muted-foreground"}`}>
                {job.stalled ? <TriangleAlert className="size-4 shrink-0" /> : <Loader2 className="size-4 shrink-0 animate-spin" />}
                <span>
                  {job.phase}
                  {!job.stalled && job.sinceStepMs !== undefined && (
                    <>
                      {" "}
                      · {job.step ? "last step" : "started"} {time(job.sinceStepMs)} ago
                    </>
                  )}
                </span>
              </p>
            )}
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div
                className={`h-full bg-primary transition-all ${running && !job.stalled && !job.step ? "animate-pulse" : ""}`}
                style={{ width: running && !job.stalled && !job.step ? "100%" : `${Math.min(100, (job.step / Math.max(1, job.steps)) * 100)}%`, opacity: running && !job.step ? 0.4 : 1 }}
              />
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
              {(
                [
                  ["Elapsed", time(job.stats.elapsedMs)],
                  [running ? "Time left" : "Finished", running ? (job.stats.etaMs === null ? "–" : time(job.stats.etaMs)) : "done"],
                  ["Speed", job.stats.stepsPerSec === null ? "–" : `${job.stats.stepsPerSec.toFixed(2)} steps/s`],
                  ["Latest loss", num(job.stats.last)],
                  ["Lowest loss", job.stats.min === null ? "–" : `${num(job.stats.min)} (step ${job.stats.minStep})`],
                  ["Average loss", num(job.stats.avg)],
                  ["Last 50 avg", num(job.stats.recent)],
                  ["First loss", num(job.stats.first)],
                  ...(job.stats.bestVal === undefined
                    ? []
                    : [
                        ["Validation loss", num(job.stats.val!)],
                        ["Best validation", `${num(job.stats.bestVal)} (step ${job.stats.bestValStep})`],
                      ]),
                  ...(job.gpu && running
                    ? [
                        ["GPU usage", `${job.gpu.busy}%`],
                        ["GPU memory", `${(job.gpu.used / 2 ** 30).toFixed(1)} / ${(job.gpu.total / 2 ** 30).toFixed(1)} GB`],
                      ]
                    : []),
                ] as [string, string][]
              ).map(([k, v]) => (
                <div key={k} className="px-0 py-1">
                  <div className="text-xs text-muted-foreground">{k}</div>
                  <div className="font-mono text-sm tabular-nums">{v}</div>
                </div>
              ))}
            </div>
            <MultiLine
              label="loss"
              at={job.at}
              series={[{ name: "loss", color: palette[0]!, values: job.history }, ...(job.stats.bestVal === undefined ? [] : [{ name: "validation", color: palette[3]!, values: job.val ?? [] }])]}
            />
          </>
        )}
        {children}
      </CardContent>
    </Card>
  );
}

const num = (x: number | null) => (x === null ? "–" : x.toFixed(3));
const time = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
};
