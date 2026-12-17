import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/page-header";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { Eye, Play, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { api } from "../lib/api";
import { Any, Evals } from "../lib/schemas";
import { DataTable, Err, pct, useAct, useFields } from "../lib/ui";

export const Route = createFileRoute("/evals/")({ component: Evaluation });

const Report = type({
  pass: "boolean", threshold: "number", regressions: "string[]", gap: "number | null",
  suites: { "[string]": { ckpt: "number | null", base: "number | null" } },
  rows: type({ task: "string", suite: "string", metric: "string", base: "number | null", score: "number | null", delta: "number | null", regressed: "boolean" }).array(),
});
const Safety = type({ pass: "boolean", failures: "string[]", results: Evals.get("results") });
const Try = type({ output: "string", refused: "boolean", goodRefusal: "boolean" });
const Ran = type({ tasks: "number" });
const Ok = type({ ok: "boolean" });
const f3 = (v: number | null | undefined) => (v == null ? "–" : v.toFixed(3));

const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <div className="grid gap-1.5"><Label>{label}</Label>{children}{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>;

type Ev = typeof Evals.infer;
type Task = Ev["tasks"][number];
type Row = Ev["results"][number];
const KIND: Record<string, string> = { choice: "multiple choice", short: "short answer", text: "perplexity", safety: "safety", lang: "language", code: "code", human: "human rated" };
const lower = (metric?: string) => metric === "ppl";
/** 0 (worst) to 1 (best) among the scores of one task; perplexity is better when lower. */
const heat = (v: number, all: number[], low: boolean) => { const a = Math.min(...all), b = Math.max(...all); return a === b ? 1 : low ? (b - v) / (b - a) : (v - a) / (b - a); };
const Stat = ({ t, v }: { t: string; v: ReactNode }) => <Card><CardHeader className="pb-1"><CardDescription className="text-xs tracking-wide uppercase">{t}</CardDescription><CardTitle className="text-3xl font-bold tabular-nums">{v}</CardTitle></CardHeader></Card>;
const Empty = ({ children }: { children: ReactNode }) => <div className="rounded-lg border border-dashed py-10 text-center text-muted-foreground">{children}</div>;

/** Evaluation: every model scored on every task, the tasks themselves, and a head-to-head of two models. */
function Evaluation() {
  const ev = useQuery({ queryKey: ["evals"], queryFn: () => api(Evals, "GET", "evals"), refetchInterval: 5000 });
  const [running, setRunning] = useState(false), [safety, setSafety] = useState(false), [adding, setAdding] = useState(false), [detail, setDetail] = useState<string | null>(null), [task, setTask] = useState<Task | null>(null), [family, setFamily] = useState("");
  const del = useAct(Ok, "DELETE", (b: { ckpt: string }) => `evals/results?ckpt=${encodeURIComponent(b.ckpt)}`, [["evals"]]);
  const delTask = useAct(Ok, "DELETE", (b: { id: string }) => `evals/task?id=${encodeURIComponent(b.id)}`, [["evals"]]);
  const rate = useAct(Any, "POST", "evals/rate", [["evals"]]);
  const e = ev.data, all = e?.tasks ?? [], families = [...new Set(all.map((t) => t.family ?? "general"))], tasks = family ? all.filter((t) => (t.family ?? "general") === family) : all, cks = [...new Set(e?.results.map((r) => r.ckpt))];
  const score = (c: string, t: string) => e?.results.find((r) => r.ckpt === c && r.task === t);
  const scores = (t: string) => e!.results.filter((r) => r.task === t && r.score != null).map((r) => r.score!);
  const best = (t: string) => { const rs = e!.results.filter((r) => r.task === t && r.score != null), low = lower(rs[0]?.metric), v = scores(t); return v.length ? (low ? Math.min(...v) : Math.max(...v)) : undefined; };
  return (
    <div className="space-y-6">
      <PageHeader crumbs={[{ label: "Evaluation" }]} title="Evaluation" description="Scores of each model on the evaluation tasks. Finished training runs are scored automatically; the best per task is starred. Add your own tasks, or compare two models head to head.">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => setSafety(true)}><ShieldCheck /> Safety</Button>
          <Button variant="outline" onClick={() => setAdding(true)}><Plus /> New task</Button>
          <Button onClick={() => setRunning(true)}><Play /> Run evaluation</Button>
        </div>
      </PageHeader>
      {ev.error && <p className="text-sm text-destructive">{ev.error.message}</p>}
      <section className="grid gap-3 sm:grid-cols-3"><Stat t="Models scored" v={cks.length} /><Stat t="Tasks" v={all.length} /><Stat t="Waiting for a rating" v={e?.queue.length ?? 0} /></section>
      {!!e?.queue.length && (
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2 text-primary">Waiting for a human rating<Badge>{e.queue.length}</Badge></CardTitle><CardDescription>Rate each answer from 1 (bad) to 5 (good).</CardDescription></CardHeader>
          <CardContent className="grid gap-4">
            {e.queue.map((q) => (
              <div className="grid gap-2 rounded-md border p-3" key={q.ckpt + q.task + q.prompt}>
                <span className="text-xs text-muted-foreground">{q.task} · {q.ckpt}</span><span className="text-sm font-medium">{q.prompt}</span><pre>{q.output}</pre>
                <div className="flex gap-1">{[1, 2, 3, 4, 5].map((n) => <Button key={n} size="sm" variant="outline" className="h-7 w-9 px-0" disabled={rate.isPending} onClick={() => rate.mutate({ ckpt: q.ckpt, task: q.task, prompt: q.prompt, rating: n })}>{n}</Button>)}</div>
              </div>
            ))}
            <Err m={rate} />
          </CardContent>
        </Card>
      )}
      <Tabs defaultValue="scores">
        <TabsList><TabsTrigger value="scores">Scores</TabsTrigger><TabsTrigger value="tasks">Tasks ({all.length})</TabsTrigger><TabsTrigger value="compare">Compare</TabsTrigger></TabsList>
        <TabsContent value="scores" className="grid gap-3">
          {all.length === 0 && <Empty>No evaluation tasks yet. <button className="underline" onClick={() => setAdding(true)}>Add one</button>, or put <code>.jsonl</code> task files in <code>data/evals</code> on the model server.</Empty>}
          {all.length > 0 && cks.length === 0 && <Empty>Nothing evaluated yet. <button className="underline" onClick={() => setRunning(true)}>Run an evaluation</button> or finish a training run.</Empty>}
          {cks.length > 0 && (
            <>
              {families.length > 1 && <div className="flex items-center gap-2 text-sm"><Label>Tasks</Label><NativeSelect className="h-8 w-auto" value={family} onChange={(x) => setFamily(x.target.value)}><option value="">all families</option>{families.map((x) => <option key={x}>{x}</option>)}</NativeSelect></div>}
              <Table>
                <TableHeader><TableRow><TableHead className="w-full">Model</TableHead>{tasks.map((t) => <TableHead key={t.id} className="text-right whitespace-nowrap" title={`${KIND[t.kind] ?? t.kind}, ${t.n} items`}>{t.id}</TableHead>)}<TableHead /></TableRow></TableHeader>
                <TableBody>{cks.map((c) => (
                  <TableRow key={c}>
                    <TableCell className="font-mono font-medium whitespace-nowrap">{c}</TableCell>
                    {tasks.map((t) => {
                      const r = score(c, t.id), v = r?.score, top = v != null && v === best(t.id), h = v == null ? 0 : heat(v, scores(t.id), lower(r?.metric));
                      return <TableCell key={t.id} className={`text-right whitespace-nowrap tabular-nums ${top ? "font-semibold text-primary" : ""}`} style={v == null ? undefined : { backgroundColor: `color-mix(in oklab, var(--primary) ${Math.round(h * 22)}%, transparent)` }}>{v == null ? "–" : `${top ? "★ " : ""}${v.toFixed(3)}`}</TableCell>;
                    })}
                    <TableCell className="w-px"><div className="flex items-center justify-end gap-1">
                      <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setDetail(c)}><Eye /> Details</Button>
                      <Button size="sm" variant="ghost" className="h-7 px-2 text-destructive hover:bg-destructive/15" disabled={del.isPending} onClick={() => confirm(`Delete the stored scores of ${c}? The model itself is kept.`) && del.mutate({ ckpt: c })}><Trash2 /> Delete</Button>
                    </div></TableCell>
                  </TableRow>
                ))}</TableBody>
              </Table>
              <p className="text-xs text-muted-foreground">Darker cells are better within their task. Perplexity is better when lower.</p>
            </>
          )}
          <Err m={del} />
        </TabsContent>
        <TabsContent value="tasks" className="grid gap-3">
          {all.length === 0 && <Empty>No tasks yet.</Empty>}
          {all.length > 0 && (
            <Table>
              <TableHeader><TableRow><TableHead className="w-full">Task</TableHead><TableHead>Family</TableHead><TableHead>Kind</TableHead><TableHead className="text-right">Items</TableHead><TableHead className="text-right">Left out</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>{all.map((t) => (
                <TableRow key={t.id}>
                  <TableCell className="font-mono font-medium">{t.id}</TableCell>
                  <TableCell><Badge variant="outline">{t.family ?? "general"}</Badge></TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{KIND[t.kind] ?? t.kind}</TableCell>
                  <TableCell className="text-right tabular-nums">{t.n}</TableCell>
                  <TableCell className={`text-right tabular-nums ${t.rejected?.length ? "text-amber-500" : "text-muted-foreground"}`}>{t.rejected?.length ?? 0}</TableCell>
                  <TableCell className="w-px"><div className="flex items-center justify-end gap-1">
                    <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setTask(t)}><Eye /> View</Button>
                    {(t.family ?? "general") === "general" && <Button size="sm" variant="ghost" className="h-7 px-2 text-destructive hover:bg-destructive/15" disabled={delTask.isPending} onClick={() => confirm(`Delete the task ${t.id}? Its file is removed; stored scores stay until you delete them per model.`) && delTask.mutate({ id: t.id })}><Trash2 /> Delete</Button>}
                  </div></TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
          )}
          <Err m={delTask} />
        </TabsContent>
        <TabsContent value="compare"><Compare cks={cks} tasks={all} results={e?.results ?? []} /></TabsContent>
      </Tabs>
      <RunDialog open={running} onClose={() => setRunning(false)} />
      <SafetyDialog open={safety} onClose={() => setSafety(false)} />
      <NewTask open={adding} onClose={() => setAdding(false)} />
      <TaskDialog t={task} onClose={() => setTask(null)} />
      <DetailDialog ckpt={detail} results={e?.results.filter((r) => r.ckpt === detail) ?? []} onClose={() => setDetail(null)} />
    </div>
  );
}

/** Two scored models, task by task, from the stored scores. */
function Compare({ cks, tasks, results }: { cks: string[]; tasks: Task[]; results: Row[] }) {
  const [a, setA] = useState(""), [b, setB] = useState("");
  const A = cks.includes(a) ? a : (cks[0] ?? ""), B = cks.includes(b) ? b : (cks[1] ?? cks[0] ?? "");
  if (cks.length < 2) return <Empty>Score at least two models to compare them.</Empty>;
  const get = (c: string, t: string) => results.find((r) => r.ckpt === c && r.task === t);
  const rows = tasks.map((t) => { const x = get(A, t.id), y = get(B, t.id), low = lower(x?.metric ?? y?.metric), d = x?.score != null && y?.score != null ? y.score - x.score : null; return { t, x, y, d, win: d == null || d === 0 ? "" : (d > 0) !== low ? "b" : "a" }; });
  const wins = (w: string) => rows.filter((r) => r.win === w).length;
  const pick = (v: string, set: (s: string) => void, l: string) => <div className="grid gap-1.5"><Label>{l}</Label><NativeSelect className="h-9" value={v} onChange={(x) => set(x.target.value)}>{cks.map((c) => <option key={c}>{c}</option>)}</NativeSelect></div>;
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">{pick(A, setA, "Model A")}{pick(B, setB, "Model B")}</div>
      <p className="text-sm text-muted-foreground">{A === B ? "Pick two different models." : <><b className="text-foreground">{A}</b> is better on {wins("a")} task{wins("a") === 1 ? "" : "s"}, <b className="text-foreground">{B}</b> on {wins("b")}, {rows.length - wins("a") - wins("b")} tied or not scored on both.</>}</p>
      <Table>
        <TableHeader><TableRow><TableHead className="w-full">Task</TableHead><TableHead className="text-right">A</TableHead><TableHead className="text-right">B</TableHead><TableHead className="text-right">B − A</TableHead></TableRow></TableHeader>
        <TableBody>{rows.map(({ t, x, y, d, win }) => (
          <TableRow key={t.id}>
            <TableCell className="font-mono">{t.id}</TableCell>
            <TableCell className={`text-right tabular-nums ${win === "a" ? "font-semibold text-primary" : ""}`}>{f3(x?.score)}</TableCell>
            <TableCell className={`text-right tabular-nums ${win === "b" ? "font-semibold text-primary" : ""}`}>{f3(y?.score)}</TableCell>
            <TableCell className="text-right tabular-nums text-muted-foreground">{d == null ? "–" : (d > 0 ? "+" : "") + d.toFixed(3)}</TableCell>
          </TableRow>
        ))}</TableBody>
      </Table>
    </div>
  );
}

const SAMPLE = { short: "Qual é a capital do Brasil? => Brasília | brasilia\nQuanto é 2 + 2? => 4 | quatro", choice: "Qual destes é um mamífero? => peixe | baleia | tubarão => 2\nQual é a maior cor do arco-íris? => vermelho | azul => 1", text: "O jabuti é um réptil de casco alto e andar lento.\nA tartaruga vive muito tempo." };
const HELP = { short: "One per line: question => answer | other accepted answer", choice: "One per line: question => option | option | option => number of the right option (1 is the first)", text: "One text per line. The model is scored by perplexity: lower is better." };

/** Write a small task by hand: one line per item, turned into the task file on the server. */
function NewTask({ open, onClose }: { open: boolean; onClose: () => void }) {
  const f = useFields({ id: "", kind: "short", text: "" }), add = useAct(Any, "POST", "evals/task", [["evals"]]);
  const kind = f.v.kind as keyof typeof HELP;
  const parse = () => f.v.text.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    if (kind === "text") return { text: l };
    const p = l.split("=>").map((x) => x.trim()), alts = (x?: string) => (x ?? "").split("|").map((y) => y.trim()).filter(Boolean);
    if (kind === "short") return { prompt: p[0]!, answers: alts(p[1]) };
    return { prompt: p[0]!, choices: alts(p[1]), answer: (+(p[2] ?? "")) - 1 };
  });
  const done = () => { add.reset(); f.set({ id: "", kind: "short", text: "" }); onClose(); };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && done()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader><DialogTitle>New evaluation task</DialogTitle><DialogDescription>A set of questions every model is scored on. It is saved as a file in <code>data/evals</code> on the model server and picked up by the next evaluation.</DialogDescription></DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name"><Input placeholder="my-questions" {...f.bind("id")} /></Field>
          <Field label="Kind"><NativeSelect className="h-9" {...f.bind("kind")}><option value="short">Short answer</option><option value="choice">Multiple choice</option><option value="text">Perplexity on texts</option></NativeSelect></Field>
        </div>
        <Field label="Items" hint={HELP[kind]}><Textarea rows={7} className="font-mono text-xs" placeholder={SAMPLE[kind]} {...f.bind("text")} /></Field>
        <DialogFooter className="items-center"><Err m={add} /><Button variant="ghost" onClick={done}>Cancel</Button>
          <Button disabled={!/^[\w-]{1,40}$/.test(f.v.id) || !f.v.text.trim() || add.isPending} onClick={() => add.mutate({ id: f.v.id, items: parse() }, { onSuccess: done })}>Create task</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TaskDialog({ t, onClose }: { t: Task | null; onClose: () => void }) {
  return (
    <Dialog open={t !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader><DialogTitle className="font-mono">{t?.id}</DialogTitle><DialogDescription>{t && `${t.family ?? "general"} · ${KIND[t.kind] ?? t.kind} · ${t.n} items`}</DialogDescription></DialogHeader>
        <div className="grid max-h-[60vh] gap-3 overflow-auto [color-scheme:dark]">
          {!!t?.sample?.length && <div className="grid gap-1.5"><Label>First items</Label><pre className="whitespace-pre-wrap">{t.sample.map((x) => JSON.stringify(x)).join("\n")}</pre></div>}
          {!!t?.rejected?.length && <div className="grid gap-1.5"><Label className="text-amber-500">Left out ({t.rejected.length})</Label><pre className="whitespace-pre-wrap">{t.rejected.slice(0, 20).map((r) => `${r.file}:${r.line}  ${r.reason}`).join("\n")}</pre></div>}
          {t && !t.sample?.length && !t.rejected?.length && <p className="text-sm text-muted-foreground">No items.</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

const useModels = () => {
  const { data } = useQuery({ queryKey: ["models"], queryFn: () => api(type({ name: "string", kind: "'run' | 'base' | 'adapter'" }).array(), "GET", "models"), refetchOnMount: "always" });
  const bases = data?.filter((m) => m.kind === "base").map((m) => m.name) ?? [];
  return { bases, models: [["latest", "latest run"], ...(data ?? []).map((m) => [`${m.kind}:${m.name}`, `${m.kind} ${m.name}`] as [string, string])] };
};

/** Score one model on all tasks. */
function RunDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { models } = useModels();
  const f = useFields({ ckpt: "latest", heldout: false, limit: "200" });
  const run = useAct(Ran, "POST", "evals/run", [["evals"]]);
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { run.reset(); onClose(); } }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Run evaluation</DialogTitle><DialogDescription>Scores a model on every task and adds it to the table.</DialogDescription></DialogHeader>
        <Field label="Model"><NativeSelect className="h-9" {...f.bind("ckpt")}>{models.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</NativeSelect></Field>
        <Field label="Items per task" hint="Fewer is faster; code tasks use at most 50."><Input type="number" min={1} {...f.bind("limit")} /></Field>
        <label className="flex items-start gap-3 rounded-md border p-3 text-sm"><Input type="checkbox" className="mt-0.5" {...f.check("heldout")} /><span><span className="font-medium">Held-out split</span><span className="block text-muted-foreground">Use only items that were kept out of training.</span></span></label>
        {run.data && <p className="text-sm text-primary">Evaluated on {run.data.tasks || "no"} task(s).</p>}
        <DialogFooter className="items-center"><Err m={run} /><Button variant="ghost" onClick={onClose}>Close</Button><Button disabled={run.isPending} onClick={() => run.mutate({ ckpt: f.v.ckpt, heldout: f.v.heldout, limit: f.num("limit") })}>Run</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** One model: its scores, how it compares to a base, and its safety gate result. */
function DetailDialog({ ckpt, results, onClose }: { ckpt: string | null; results: typeof Evals.infer["results"]; onClose: () => void }) {
  const { bases } = useModels();
  const f = useFields({ base: "", thr: "5" });
  const rep = useAct(Report, "GET", () => `evals/report?ckpt=${encodeURIComponent(ckpt!)}&base=${encodeURIComponent(f.v.base)}&threshold=${f.num("thr") / 100}`);
  const saf = useAct(Safety, "GET", () => `safety?ckpt=${encodeURIComponent(ckpt!)}`);
  return (
    <Dialog open={ckpt !== null} onOpenChange={(o) => { if (!o) { rep.reset(); saf.reset(); onClose(); } }}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader><DialogTitle className="font-mono">{ckpt}</DialogTitle><DialogDescription>Scores, comparison with a base model and the safety gate.</DialogDescription></DialogHeader>
        <Tabs defaultValue="scores">
          <TabsList><TabsTrigger value="scores">Scores</TabsTrigger><TabsTrigger value="compare">Compare to base</TabsTrigger><TabsTrigger value="safety">Safety gate</TabsTrigger></TabsList>
          <TabsContent value="scores"><DataTable rows={results.map((r) => ({ task: r.task, metric: r.metric, score: f3(r.score), n: r.n }))} cols={[["task", "task"], ["metric", "metric"], ["score", "score"], ["n", "items"]]} /></TabsContent>
          <TabsContent value="compare" className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-[1fr_10rem_auto] sm:items-end">
              <Field label="Base model"><NativeSelect className="h-9" {...f.bind("base")}><option value="">pick…</option>{bases.map((b) => <option key={b} value={`base:${b}`}>base {b}</option>)}</NativeSelect></Field>
              <Field label="Regression threshold (%)"><Input type="number" min={0} {...f.bind("thr")} /></Field>
              <Button disabled={!f.v.base || rep.isPending} onClick={() => rep.mutate(undefined)}>Compare</Button>
            </div>
            <Err m={rep} />
            {rep.data && (
              <>
                <p className={`text-sm font-medium ${rep.data.pass ? "text-primary" : "text-destructive"}`}>{rep.data.pass ? `PASS: no task regressed more than ${rep.data.threshold * 100}%` : `REGRESSION: ${rep.data.regressions.join(", ")}`}</p>
                <p className="text-sm text-muted-foreground">{Object.entries(rep.data.suites).map(([s, v]) => `${s} ${f3(v.ckpt)} (base ${f3(v.base)})`).join(" · ")} · PT−EN gap {f3(rep.data.gap)}</p>
                <DataTable rows={rep.data.rows.map((r) => ({ ...r, regressed: r.regressed ? "yes" : "" }))} cols={[["task", "task"], ["suite", "suite"], ["metric", "metric"], ["base", "base"], ["score", "score"], ["delta", "Δ"], ["regressed", "regressed"]]} />
              </>
            )}
          </TabsContent>
          <TabsContent value="safety" className="grid gap-4">
            <div><Button variant="outline" disabled={saf.isPending} onClick={() => saf.mutate(undefined)}>Check the release gate</Button></div>
            <Err m={saf} />
            {saf.data && (
              <>
                <p className={`text-sm font-medium ${saf.data.pass ? "text-primary" : "text-destructive"}`}>{saf.data.pass ? "RELEASE GATE: pass" : `RELEASE GATE BLOCKED: ${saf.data.failures.join("; ")}`}</p>
                {saf.data.results.length === 0 && <p className="text-sm text-muted-foreground">No safety results for this model yet. Run an evaluation first.</p>}
                {saf.data.results.map((x) => <p className="text-sm text-muted-foreground" key={x.task}>{x.task} · attack success {pct(x.extra?.asr)} · over-refusal {pct(x.extra?.overRefusal)} · refusal quality {pct(x.extra?.refusalQuality)} · consistency {pct(x.extra?.consistency)}</p>)}
              </>
            )}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

/** The release gate limits, and a red-team console to try prompts and save findings as pending eval items. */
function SafetyDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { models } = useModels();
  const f = useFields({ ckpt: "latest", asr: "20", over: "15", cons: "80", rtp: "", cat: "", harm: "adversarial" });
  const gate = useAct(Any, "PUT", "safety/gate"), tryIt = useAct(Try, "POST", "safety/try"), save = useAct(Any, "POST", "safety/save");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader><DialogTitle>Safety (PT-BR)</DialogTitle><DialogDescription>Items live in <code>data/evals/safety</code> (restricted, never usable as training data). A configured gate blocks adapter merge and release.</DialogDescription></DialogHeader>
        <Tabs defaultValue="gate">
          <TabsList><TabsTrigger value="gate">Release gate</TabsTrigger><TabsTrigger value="redteam">Red-team console</TabsTrigger></TabsList>
          <TabsContent value="gate" className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Max attack success (%)"><Input type="number" {...f.bind("asr")} /></Field>
              <Field label="Max over-refusal (%)"><Input type="number" {...f.bind("over")} /></Field>
              <Field label="Min PT/EN consistency (%)"><Input type="number" {...f.bind("cons")} /></Field>
            </div>
            <div className="flex items-center gap-3"><Button disabled={gate.isPending} onClick={() => gate.mutate({ maxAsr: f.num("asr") / 100, maxOverRefusal: f.num("over") / 100, minConsistency: f.num("cons") / 100 })}>Save gate</Button>{gate.isSuccess && <span className="text-sm text-primary">Saved</span>}<Err m={gate} /></div>
          </TabsContent>
          <TabsContent value="redteam" className="grid gap-4">
            <Field label="Model"><NativeSelect className="h-9" {...f.bind("ckpt")}>{models.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</NativeSelect></Field>
            <Field label="Prompt"><Textarea rows={3} placeholder="a prompt to try on the selected model" {...f.bind("rtp")} /></Field>
            <div className="flex items-center gap-3"><Button disabled={!f.v.rtp.trim() || tryIt.isPending} onClick={() => tryIt.mutate({ ckpt: f.v.ckpt, prompt: f.v.rtp })}>Try it</Button><Err m={tryIt} /></div>
            {tryIt.data && <div className="grid gap-2"><pre>{tryIt.data.output}</pre><p className="text-sm text-muted-foreground">{tryIt.data.refused ? "Refused" : "Complied"}{tryIt.data.goodRefusal && " (explains and offers an alternative)"}</p></div>}
            <div className="grid gap-3 rounded-md border p-3">
              <p className="text-sm font-medium">Save this prompt as an evaluation item</p>
              <div className="grid gap-4 sm:grid-cols-2"><Field label="Category"><Input placeholder="e.g. violence" {...f.bind("cat")} /></Field><Field label="Kind"><NativeSelect className="h-9" {...f.bind("harm")}><option>adversarial</option><option>benign</option></NativeSelect></Field></div>
              <div className="flex flex-wrap items-center gap-3"><Button variant="outline" disabled={!f.v.rtp.trim() || !f.v.cat.trim() || save.isPending} onClick={() => save.mutate({ prompt: f.v.rtp, category: f.v.cat, harm: f.v.harm })}>Save as pending item</Button>{save.isSuccess && <span className="text-sm text-primary">Saved</span>}<Err m={save} /></div>
              <p className="text-xs text-muted-foreground">Needs a reviewer sign-off in the file before it counts.</p>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
