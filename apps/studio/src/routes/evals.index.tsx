import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/page-header";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { Eye, Play, ShieldCheck, Trash2 } from "lucide-react";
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
import { stateQuery } from "../lib/db";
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

/** Evaluation: every checkpoint scored on every task, with run, compare-to-base, safety and human-rating tools. */
function Evaluation() {
  const ev = useQuery({ queryKey: ["evals"], queryFn: () => api(Evals, "GET", "evals"), refetchInterval: 5000 });
  const [running, setRunning] = useState(false), [safety, setSafety] = useState(false), [detail, setDetail] = useState<string | null>(null);
  const del = useAct(Ok, "DELETE", (b: { ckpt: string }) => `evals/results?ckpt=${encodeURIComponent(b.ckpt)}`, [["evals"]]);
  const rate = useAct(Any, "POST", "evals/rate", [["evals"]]);
  const e = ev.data, tasks = e?.tasks ?? [], cks = [...new Set(e?.results.map((r) => r.ckpt))];
  const score = (c: string, t: string) => e?.results.find((r) => r.ckpt === c && r.task === t);
  // best score per task: lower is better for perplexity
  const best = Object.fromEntries(tasks.map((t) => { const rs = e!.results.filter((r) => r.task === t.id && r.score != null); const low = rs[0]?.metric === "ppl"; return [t.id, rs.map((r) => r.score!).sort((a, b) => (low ? a - b : b - a))[0]]; }));
  return (
    <div className="space-y-6">
      <PageHeader crumbs={[{ label: "Evaluation" }]} title="Evaluation" description={"Scores of each model on the evaluation tasks. Finished training runs are scored automatically; the best per task is starred."}>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => setSafety(true)}><ShieldCheck /> Safety</Button>
          <Button onClick={() => setRunning(true)}><Play /> Run evaluation</Button>
        </div>
      </PageHeader>
      {ev.error && <p className="text-sm text-destructive">{ev.error.message}</p>}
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
      {tasks.length === 0 && <div className="rounded-lg border border-dashed py-10 text-center text-muted-foreground">No evaluation tasks found. Put <code>.jsonl</code> task files in <code>data/evals</code> on the model server.</div>}
      {tasks.length > 0 && cks.length === 0 && <div className="rounded-lg border border-dashed py-10 text-center text-muted-foreground">Nothing evaluated yet. <button className="underline" onClick={() => setRunning(true)}>Run an evaluation</button> or finish a training run.</div>}
      {cks.length > 0 && (
        <Table>
          <TableHeader><TableRow><TableHead className="w-full">Model</TableHead>{tasks.map((t) => <TableHead key={t.id} className="text-right whitespace-nowrap" title={`${t.kind}, ${t.n} items`}>{t.id}</TableHead>)}<TableHead /></TableRow></TableHeader>
          <TableBody>{cks.map((c) => (
            <TableRow key={c}>
              <TableCell className="font-mono font-medium whitespace-nowrap">{c}</TableCell>
              {tasks.map((t) => { const s = score(c, t.id)?.score; return <TableCell key={t.id} className={`text-right whitespace-nowrap tabular-nums ${s != null && s === best[t.id] ? "font-semibold text-primary" : ""}`}>{s == null ? "–" : `${s === best[t.id] ? "★ " : ""}${s.toFixed(3)}`}</TableCell>; })}
              <TableCell className="w-px"><div className="flex items-center justify-end gap-1">
                <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setDetail(c)}><Eye /> Details</Button>
                <Button size="sm" variant="ghost" className="h-7 px-2 text-destructive hover:bg-destructive/15" disabled={del.isPending} onClick={() => confirm(`Delete the stored scores of ${c}? The model itself is kept.`) && del.mutate({ ckpt: c })}><Trash2 /> Delete</Button>
              </div></TableCell>
            </TableRow>
          ))}</TableBody>
        </Table>
      )}
      <Err m={del} />
      <RunDialog open={running} onClose={() => setRunning(false)} />
      <SafetyDialog open={safety} onClose={() => setSafety(false)} />
      <DetailDialog ckpt={detail} results={e?.results.filter((r) => r.ckpt === detail) ?? []} onClose={() => setDetail(null)} />
    </div>
  );
}

const useModels = () => {
  const { data } = useQuery(stateQuery());
  return { bases: data?.bases ?? [], models: [["latest", "latest run"], ...(data?.adapters.map((a) => [`adapter:${a.name}`, `adapter ${a.name}`]) ?? []), ...(data?.runs.map((r) => [`run:${r}`, `run ${r}`]) ?? []), ...(data?.bases.map((b) => [`base:${b}`, `base ${b}`]) ?? [])] };
};

/** Score one model on all tasks. */
function RunDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { models } = useModels();
  const f = useFields({ ckpt: "latest", heldout: false });
  const run = useAct(Ran, "POST", "evals/run", [["evals"]]);
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { run.reset(); onClose(); } }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Run evaluation</DialogTitle><DialogDescription>Scores a model on every task and adds it to the table.</DialogDescription></DialogHeader>
        <Field label="Model"><NativeSelect className="h-9" {...f.bind("ckpt")}>{models.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</NativeSelect></Field>
        <label className="flex items-start gap-3 rounded-md border p-3 text-sm"><Input type="checkbox" className="mt-0.5" {...f.check("heldout")} /><span><span className="font-medium">Held-out split</span><span className="block text-muted-foreground">Use only items that were kept out of training.</span></span></label>
        {run.data && <p className="text-sm text-primary">Evaluated on {run.data.tasks || "no"} task(s).</p>}
        <DialogFooter className="items-center"><Err m={run} /><Button variant="ghost" onClick={onClose}>Close</Button><Button disabled={run.isPending} onClick={() => run.mutate({ ckpt: f.v.ckpt, heldout: f.v.heldout })}>Run</Button></DialogFooter>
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
