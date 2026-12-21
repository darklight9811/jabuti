import { confirmAsk } from "@/shared/components/dialogs";
import { RowActions } from "@/shared/components/row-actions";
import { PageHeader } from "@/features/shell/ui/page-header";
import { Eye, Play, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Label } from "@/shared/ui/label";
import { NativeSelect } from "@/shared/ui/native-select";
import { SelectCell, SelectHead, SelectionBar, useSelection } from "@/shared/components/selection";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { Err, Empty } from "@/shared/components/bits";
import { Task, Safety, KIND } from "@/features/evals/domain/schemas";
import { useEvals, useDeleteResults, useDeleteTask, useRate } from "@/features/evals/io/hooks";
import { lower, heat } from "@/features/evals/helpers/score";
import { Stat } from "@/features/evals/ui/bits";
import { Compare } from "@/features/evals/ui/compare";
import { DetailDialog } from "@/features/evals/ui/detail-dialog";
import { NewTask } from "@/features/evals/ui/new-task";
import { RunDialog } from "@/features/evals/ui/run-dialog";
import { SafetyDialog } from "@/features/evals/ui/safety-dialog";
import { TaskDialog } from "@/features/evals/ui/task-dialog";
import { Model, Models } from "@/features/models/domain/schemas";
import { Details } from "@/features/models/ui/model-details";

/** Evaluation: every model scored on every task, the tasks themselves, and a head-to-head of two models. */
export function Evaluation() {
  const ev = useEvals();
  const [running, setRunning] = useState(false),
    [safety, setSafety] = useState(false),
    [adding, setAdding] = useState(false),
    [detail, setDetail] = useState<string | null>(null),
    [task, setTask] = useState<Task | null>(null),
    [family, setFamily] = useState("");
  const del = useDeleteResults(),
    delTask = useDeleteTask(),
    rate = useRate();
  const e = ev.data,
    all = e?.tasks ?? [],
    families = [...new Set(all.map((t) => t.family ?? "general"))],
    tasks = family ? all.filter((t) => (t.family ?? "general") === family) : all,
    cks = [...new Set(e?.results.map((r) => r.ckpt))];
  const ckSel = useSelection(cks),
    taskSel = useSelection(all.filter((t) => (t.family ?? "general") === "general").map((t) => t.id));
  const score = (c: string, t: string) => e?.results.find((r) => r.ckpt === c && r.task === t);
  const scores = (t: string) => e!.results.filter((r) => r.task === t && r.score != null).map((r) => r.score!);
  const best = (t: string) => {
    const rs = e!.results.filter((r) => r.task === t && r.score != null),
      low = lower(rs[0]?.metric),
      v = scores(t);
    return v.length ? (low ? Math.min(...v) : Math.max(...v)) : undefined;
  };
  return (
    <div className="space-y-6">
      <PageHeader
        crumbs={[{ label: "Evaluation" }]}
        title="Evaluation"
        description="Scores of each model on the evaluation tasks. Finished training runs are scored automatically; the best per task is starred. Add your own tasks, or compare two models head to head."
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => setSafety(true)}>
            <ShieldCheck /> Safety
          </Button>
          <Button variant="outline" onClick={() => setAdding(true)}>
            <Plus /> New task
          </Button>
          <Button onClick={() => setRunning(true)}>
            <Play /> Run evaluation
          </Button>
        </div>
      </PageHeader>
      {ev.error && <p className="text-sm text-destructive">{ev.error.message}</p>}
      <section className="grid gap-3 sm:grid-cols-3">
        <Stat t="Models scored" v={cks.length} />
        <Stat t="Tasks" v={all.length} />
        <Stat t="Waiting for a rating" v={e?.queue.length ?? 0} />
      </section>
      {!!e?.queue.length && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-primary">
              Waiting for a human rating<Badge>{e.queue.length}</Badge>
            </CardTitle>
            <CardDescription>Rate each answer from 1 (bad) to 5 (good).</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            {e.queue.map((q) => (
              <div className="grid gap-2 border-b py-3 last:border-0" key={q.ckpt + q.task + q.prompt}>
                <span className="text-xs text-muted-foreground">
                  {q.task} · {q.ckpt}
                </span>
                <span className="text-sm font-medium">{q.prompt}</span>
                <pre>{q.output}</pre>
                <div className="flex gap-1">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <Button
                      key={n}
                      size="sm"
                      variant="outline"
                      className="h-7 w-9 px-0"
                      disabled={rate.isPending}
                      onClick={() => rate.mutate({ ckpt: q.ckpt, task: q.task, prompt: q.prompt, rating: n })}
                    >
                      {n}
                    </Button>
                  ))}
                </div>
              </div>
            ))}
            <Err m={rate} />
          </CardContent>
        </Card>
      )}
      <Tabs defaultValue="scores">
        <TabsList>
          <TabsTrigger value="scores">Scores</TabsTrigger>
          <TabsTrigger value="tasks">Tasks ({all.length})</TabsTrigger>
          <TabsTrigger value="compare">Compare</TabsTrigger>
        </TabsList>
        <TabsContent value="scores" className="grid gap-3">
          {all.length === 0 && (
            <Empty>
              No evaluation tasks yet.{" "}
              <button className="underline" onClick={() => setAdding(true)}>
                Add one
              </button>
              , or put <code>.jsonl</code> task files in <code>data/evals</code> on the model server.
            </Empty>
          )}
          {all.length > 0 && cks.length === 0 && (
            <Empty>
              Nothing evaluated yet.{" "}
              <button className="underline" onClick={() => setRunning(true)}>
                Run an evaluation
              </button>{" "}
              or finish a training run.
            </Empty>
          )}
          {cks.length > 0 && (
            <>
              {families.length > 1 && (
                <div className="flex items-center gap-2 text-sm">
                  <Label>Tasks</Label>
                  <NativeSelect className="h-8 w-auto" value={family} onChange={(x) => setFamily(x.target.value)}>
                    <option value="">all families</option>
                    {families.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </NativeSelect>
                </div>
              )}
              <SelectionBar sel={ckSel} what="models' stored scores" warn="The models themselves are kept." remove={(ckpt) => del.mutateAsync({ ckpt })} />
              <Table>
                <TableHeader>
                  <TableRow>
                    <SelectHead sel={ckSel} />
                    <TableHead className="w-full">Model</TableHead>
                    {tasks.map((t) => (
                      <TableHead key={t.id} className="text-right whitespace-nowrap" title={`${KIND[t.kind] ?? t.kind}, ${t.n} items`}>
                        {t.id}
                      </TableHead>
                    ))}
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {cks.map((c) => (
                    <TableRow key={c}>
                      <SelectCell sel={ckSel} id={c} />
                      <TableCell className="font-mono font-medium whitespace-nowrap">{c}</TableCell>
                      {tasks.map((t) => {
                        const r = score(c, t.id),
                          v = r?.score,
                          top = v != null && v === best(t.id),
                          h = v == null ? 0 : heat(v, scores(t.id), lower(r?.metric));
                        return (
                          <TableCell
                            key={t.id}
                            className={`text-right whitespace-nowrap tabular-nums ${top ? "font-semibold text-primary" : ""}`}
                            style={v == null ? undefined : { backgroundColor: `color-mix(in oklab, var(--primary) ${Math.round(h * 22)}%, transparent)` }}
                          >
                            {v == null ? "–" : `${top ? "★ " : ""}${v.toFixed(3)}`}
                          </TableCell>
                        );
                      })}
                      <TableCell className="w-px">
                        <RowActions>
                          <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setDetail(c)}>
                            <Eye /> Details
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-destructive hover:bg-destructive/15"
                            disabled={del.isPending}
                            onClick={async () => (await confirmAsk(`Delete the stored scores of ${c}? The model itself is kept.`)) && del.mutate({ ckpt: c })}
                          >
                            <Trash2 /> Delete
                          </Button>
                        </RowActions>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <p className="text-xs text-muted-foreground">Darker cells are better within their task. Perplexity is better when lower.</p>
            </>
          )}
          <Err m={del} />
        </TabsContent>
        <TabsContent value="tasks" className="grid gap-3">
          {all.length === 0 && <Empty>No tasks yet.</Empty>}
          {all.length > 0 && <SelectionBar sel={taskSel} what="tasks" warn="Their files are removed; stored scores stay." remove={(id) => delTask.mutateAsync({ id })} />}
          {all.length > 0 && (
            <Table>
              <TableHeader>
                <TableRow>
                  <SelectHead sel={taskSel} />
                  <TableHead className="w-full">Task</TableHead>
                  <TableHead>Family</TableHead>
                  <TableHead>Kind</TableHead>
                  <TableHead className="text-right">Items</TableHead>
                  <TableHead className="text-right">Left out</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {all.map((t) => (
                  <TableRow key={t.id}>
                    <SelectCell sel={taskSel} id={t.id} disabled={(t.family ?? "general") !== "general"} />
                    <TableCell className="font-mono font-medium">{t.id}</TableCell>
                    <TableCell>
                      <Badge variant="outline">{t.family ?? "general"}</Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{KIND[t.kind] ?? t.kind}</TableCell>
                    <TableCell className="text-right tabular-nums">{t.n}</TableCell>
                    <TableCell className={`text-right tabular-nums ${t.rejected?.length ? "text-amber-500" : "text-muted-foreground"}`}>{t.rejected?.length ?? 0}</TableCell>
                    <TableCell className="w-px">
                      <RowActions>
                        <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setTask(t)}>
                          <Eye /> View
                        </Button>
                        {(t.family ?? "general") === "general" && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-destructive hover:bg-destructive/15"
                            disabled={delTask.isPending}
                            onClick={async () =>
                              (await confirmAsk(`Delete the task ${t.id}? Its file is removed; stored scores stay until you delete them per model.`)) && delTask.mutate({ id: t.id })
                            }
                          >
                            <Trash2 /> Delete
                          </Button>
                        )}
                      </RowActions>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <Err m={delTask} />
        </TabsContent>
        <TabsContent value="compare">
          <Compare cks={cks} tasks={all} results={e?.results ?? []} />
        </TabsContent>
      </Tabs>
      <RunDialog open={running} onClose={() => setRunning(false)} />
      <SafetyDialog open={safety} onClose={() => setSafety(false)} />
      <NewTask open={adding} onClose={() => setAdding(false)} />
      <TaskDialog t={task} onClose={() => setTask(null)} />
      <DetailDialog ckpt={detail} results={e?.results.filter((r) => r.ckpt === detail) ?? []} onClose={() => setDetail(null)} />
    </div>
  );
}
