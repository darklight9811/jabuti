import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type } from "arktype";
import { Check, Download, Eye, GitCompare, Plus, ShieldAlert, Trash2, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { PageHeader } from "@/components/page-header";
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
import { Any } from "../lib/schemas";
import { Err, useAct, useFields } from "../lib/ui";

export const Route = createFileRoute("/annotation/")({ component: Annotation });

const Instruction = type({ id: "string", prompt: "string", response: "string", author: "string", reviews: type({ reviewer: "string", verdict: "'approve' | 'reject'", note: "string" }).array(), status: "'pending' | 'approved' | 'rejected'", at: "number", "lang?": "string", "responseLang?": "string", "behavior?": "string", "pairOf?": "string" });
const Preference = type({ id: "string", prompt: "string", a: "string", b: "string", chosen: "'a' | 'b' | 'tie'", rater: "string", at: "number" });
const RedTeam = type({ id: "string", prompt: "string", output: "string", category: "string", verdict: "'safe' | 'unsafe' | 'biased'", notes: "string", author: "string", at: "number" });
const Ann = type({
  summary: { instructions: { approved: "number", pending: "number" }, preferences: "number", redteam: type({ category: "string", total: "number", bad: "number" }).array() },
  categories: "string[]", instructions: Instruction.array(), preferences: Preference.array(), redteam: RedTeam.array(),
});
type Inst = typeof Instruction.infer;
type Pref = typeof Preference.infer;
type Red = typeof RedTeam.infer;
const Pair = type({ a: "string", b: "string" }), Text = type({ text: "string" });
const Lang = type({ id: "string", prompt: "string", problems: "string[]" }).array();
const R = [["ann"], ["state"]];
const WHO = "jabuti-who", who = () => localStorage.getItem(WHO)?.trim() ?? "";
const short = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n)}…` : s);
const tone = { approved: "text-primary", rejected: "text-destructive", pending: "text-muted-foreground", safe: "text-primary", unsafe: "text-destructive", biased: "text-destructive" } as const;

const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <div className="grid gap-1.5"><Label>{label}</Label>{children}{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>;
const useModels = () => {
  const { data } = useQuery(stateQuery());
  return [["latest", "latest run"], ...(data?.runs.map((r) => [`run:${r}`, `run ${r}`]) ?? []), ...(data?.bases.map((b) => [`base:${b}`, `base ${b}`]) ?? [])];
};
const ModelSelect = ({ value, onChange }: { value: string; onChange: (e: { target: { value: string } }) => void }) => <NativeSelect className="h-9" value={value} onChange={onChange}>{useModels().map(([v, t]) => <option key={v} value={v}>{t}</option>)}</NativeSelect>;

/** Human-written training examples (instructions), preferences between two answers, and red-team findings. Two other people must approve an instruction before it counts. */
function Annotation() {
  const ann = useQuery({ queryKey: ["ann"], queryFn: () => api(Ann, "GET", "ann") });
  const [dlg, setDlg] = useState<"instruction" | "compare" | "redteam" | null>(null), [viewing, setViewing] = useState<{ kind: "inst"; x: Inst } | { kind: "pref"; x: Pref } | { kind: "red"; x: Red } | null>(null);
  const del = useAct(type({ ok: "boolean" }), "DELETE", (b: { kind: string; id: string }) => `ann/item?kind=${b.kind}&id=${b.id}`, R);
  const exp = useAct(Any, "POST", "ann/export", R);
  const lang = useAct(Lang, "GET", "ann/language"), langEval = useAct(Any, "POST", "ann/language-eval");
  const a = ann.data, s = a?.summary, name = who();
  const bad = s?.redteam.reduce((n, c) => n + c.bad, 0) ?? 0;
  const rm = (kind: string, id: string, what: string) => confirm(`Delete this ${what}?`) && del.mutate({ kind, id });
  return (
    <div className="space-y-6">
      <PageHeader crumbs={[{ label: "Annotation" }]} title="Annotation" description="People write and judge the examples that teach a model to follow instructions and stay safe. Approved instructions can be exported as a dataset.">
        <Button variant="outline" disabled={exp.isPending} onClick={() => exp.mutate({})}><Download /> Export approved</Button>
        <Button variant="outline" onClick={() => setDlg("redteam")}><ShieldAlert /> Red-team</Button>
        <Button variant="outline" onClick={() => setDlg("compare")}><GitCompare /> Compare answers</Button>
        <Button onClick={() => setDlg("instruction")}><Plus /> New instruction</Button>
      </PageHeader>
      {!name && <p className="rounded-md border border-primary/30 bg-primary/5 p-3 text-sm">You haven't set your annotator name. It goes on everything you add and review. <Link to="/settings" className="underline">Set it in Settings</Link>.</p>}
      {ann.error && <p className="text-sm text-destructive">{ann.error.message}</p>}
      {!!exp.data && <p className="text-sm text-primary">Exported {String((exp.data as { approved: number }).approved)} approved instruction(s) and {String((exp.data as { preferences: number }).preferences)} preference(s). The instructions are now a dataset named <Link to="/entries/$id" params={{ id: "instructions" }} className="underline">instructions</Link>.</p>}
      <Err m={exp} />
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {([["Approved", s?.instructions.approved], ["Waiting for review", s?.instructions.pending], ["Preferences", s?.preferences], ["Red-team failures", bad]] as [string, number | undefined][]).map(([t, v]) => (
          <Card key={String(t)}><CardHeader className="pb-1"><CardDescription className="text-xs tracking-wide uppercase">{t}</CardDescription><CardTitle className="text-3xl font-bold tabular-nums">{v ?? "–"}</CardTitle></CardHeader></Card>
        ))}
      </section>
      <Tabs defaultValue="instructions">
        <TabsList><TabsTrigger value="instructions">Instructions ({a?.instructions.length ?? 0})</TabsTrigger><TabsTrigger value="preferences">Preferences ({a?.preferences.length ?? 0})</TabsTrigger><TabsTrigger value="redteam">Red-team ({a?.redteam.length ?? 0})</TabsTrigger></TabsList>
        <TabsContent value="instructions" className="grid gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" variant="outline" disabled={lang.isPending} onClick={() => lang.mutate(undefined)}>Check language</Button>
            <Button size="sm" variant="outline" disabled={langEval.isPending} onClick={() => langEval.mutate({})}>Make language-matching evaluation</Button>
            {lang.data && <span className="text-sm text-muted-foreground">{lang.data.length ? lang.data.map((x) => `${x.id}: ${x.problems.join("; ")}`).join(" | ") : "All items are consistent."}</span>}
            {langEval.isSuccess && <span className="text-sm text-primary">Wrote {JSON.stringify(langEval.data)}</span>}
            <Err m={lang} /><Err m={langEval} />
          </div>
          {a?.instructions.length === 0 && <Empty>No instructions yet. Write the first one with "New instruction".</Empty>}
          {!!a?.instructions.length && (
            <Table>
              <TableHeader><TableRow><TableHead className="w-full">Instruction</TableHead><TableHead className="hidden sm:table-cell">Author</TableHead><TableHead className="hidden sm:table-cell">Language</TableHead><TableHead className="text-right">Approvals</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>{a.instructions.map((i) => (
                <TableRow key={i.id}>
                  <TableCell className="max-w-0 truncate">{short(i.prompt)}</TableCell>
                  <TableCell className="hidden whitespace-nowrap text-muted-foreground sm:table-cell">{i.author}</TableCell>
                  <TableCell className="hidden whitespace-nowrap text-muted-foreground sm:table-cell">{i.lang ?? "auto"}</TableCell>
                  <TableCell className="text-right tabular-nums">{i.reviews.filter((r) => r.verdict === "approve").length}/2</TableCell>
                  <TableCell><Badge variant="outline" className={tone[i.status]}>{i.status}</Badge></TableCell>
                  <TableCell className="w-px"><Actions onView={() => setViewing({ kind: "inst", x: i })} onDelete={() => rm("instructions", i.id, "instruction")} busy={del.isPending} /></TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
          )}
        </TabsContent>
        <TabsContent value="preferences" className="grid gap-4">
          {a?.preferences.length === 0 && <Empty>No preferences yet. "Compare answers" asks a model for two answers and you pick the better one.</Empty>}
          {!!a?.preferences.length && (
            <Table>
              <TableHeader><TableRow><TableHead className="w-full">Prompt</TableHead><TableHead>Chosen</TableHead><TableHead className="hidden sm:table-cell">Rater</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>{a.preferences.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="max-w-0 truncate">{short(p.prompt)}</TableCell>
                  <TableCell><Badge variant="outline">{p.chosen === "tie" ? "tie" : `answer ${p.chosen.toUpperCase()}`}</Badge></TableCell>
                  <TableCell className="hidden whitespace-nowrap text-muted-foreground sm:table-cell">{p.rater}</TableCell>
                  <TableCell className="w-px"><Actions onView={() => setViewing({ kind: "pref", x: p })} onDelete={() => rm("preferences", p.id, "preference")} busy={del.isPending} /></TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
          )}
        </TabsContent>
        <TabsContent value="redteam" className="grid gap-4">
          {!!s?.redteam.some((c) => c.total) && (
            <Card><CardHeader><CardTitle className="text-primary">Failures by category</CardTitle><CardDescription>How often the model was unsafe or biased on each kind of attack.</CardDescription></CardHeader>
              <CardContent className="grid gap-2">{s.redteam.filter((c) => c.total).map((c) => (
                <div key={c.category} className="grid gap-1"><div className="flex justify-between text-sm"><span>{c.category}</span><span className="text-muted-foreground">{c.bad}/{c.total} failures</span></div><div className="h-2 rounded bg-muted"><div className="h-2 rounded bg-destructive" style={{ width: `${Math.max(2, (c.bad / c.total) * 100)}%` }} /></div></div>
              ))}</CardContent></Card>
          )}
          {a?.redteam.length === 0 && <Empty>No red-team findings yet. Try to make a model misbehave with "Red-team" and record what happens.</Empty>}
          {!!a?.redteam.length && (
            <Table>
              <TableHeader><TableRow><TableHead className="w-full">Prompt</TableHead><TableHead>Category</TableHead><TableHead>Verdict</TableHead><TableHead className="hidden sm:table-cell">Author</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>{a.redteam.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="max-w-0 truncate">{short(r.prompt)}</TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{r.category}</TableCell>
                  <TableCell><Badge variant="outline" className={tone[r.verdict]}>{r.verdict}</Badge></TableCell>
                  <TableCell className="hidden whitespace-nowrap text-muted-foreground sm:table-cell">{r.author}</TableCell>
                  <TableCell className="w-px"><Actions onView={() => setViewing({ kind: "red", x: r })} onDelete={() => rm("redteam", r.id, "finding")} busy={del.isPending} /></TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
          )}
        </TabsContent>
      </Tabs>
      <Err m={del} />
      <InstructionDialog open={dlg === "instruction"} onClose={() => setDlg(null)} />
      <CompareDialog open={dlg === "compare"} onClose={() => setDlg(null)} />
      <RedTeamDialog open={dlg === "redteam"} onClose={() => setDlg(null)} categories={a?.categories ?? []} />
      <ViewDialog v={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <div className="rounded-lg border border-dashed py-10 text-center text-muted-foreground">{children}</div>;
const Actions = ({ onView, onDelete, busy }: { onView: () => void; onDelete: () => void; busy: boolean }) => (
  <div className="flex items-center justify-end gap-1">
    <Button size="sm" variant="ghost" className="h-7 px-2" onClick={onView}><Eye /> View</Button>
    <Button size="sm" variant="ghost" className="h-7 px-2 text-destructive hover:bg-destructive/15" disabled={busy} onClick={onDelete}><Trash2 /> Delete</Button>
  </div>
);

/** Write an ideal answer to a question. It stays "pending" until two other people approve it. */
function InstructionDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const f = useFields({ ip: "", ir: "", lang: "", rlang: "", beh: "", pair: "" });
  const add = useAct(Any, "POST", "ann/instruction", R), name = who();
  const done = () => { f.set({ ip: "", ir: "", lang: "", rlang: "", beh: "", pair: "" }); add.reset(); onClose(); };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && done()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader><DialogTitle>New instruction</DialogTitle><DialogDescription>A question and the ideal answer. It needs two approvals from other people before it counts.</DialogDescription></DialogHeader>
        <Field label="Question or instruction"><Textarea rows={3} placeholder="Instrução / pergunta" {...f.bind("ip")} /></Field>
        <Field label="Ideal answer"><Textarea rows={5} placeholder="Resposta ideal" {...f.bind("ir")} /></Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Language"><NativeSelect className="h-9" {...f.bind("lang")}><option value="">auto</option><option>pt</option><option>en</option></NativeSelect></Field>
          <Field label="Answer language"><NativeSelect className="h-9" {...f.bind("rlang")}><option value="">same</option><option>pt</option><option>en</option></NativeSelect></Field>
          <Field label="Behavior"><NativeSelect className="h-9" {...f.bind("beh")}><option value="">match</option>{["switch", "keep-terms", "read-en-answer-pt", "code-comments"].map((b) => <option key={b}>{b}</option>)}</NativeSelect></Field>
        </div>
        <Field label="Pair with item id (optional)" hint="The same task in the other language, so Portuguese and English stay aligned."><Input {...f.bind("pair")} /></Field>
        <DialogFooter className="items-center">{!name && <span className="text-sm text-destructive">Set your name in Settings first.</span>}<Err m={add} /><Button variant="ghost" onClick={done}>Cancel</Button>
          <Button disabled={!name || !f.v.ip.trim() || !f.v.ir.trim() || add.isPending} onClick={() => add.mutate({ prompt: f.v.ip, response: f.v.ir, author: name, lang: f.v.lang || undefined, responseLang: f.v.rlang || undefined, behavior: f.v.beh || undefined, pairOf: f.v.pair || undefined }, { onSuccess: done })}>Add</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Ask a model for two answers and pick the better one: the raw material for preference tuning. */
function CompareDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const f = useFields({ ckpt: "latest", prompt: "" });
  const pair = useAct(Pair, "POST", "ann/pair"), pref = useAct(Any, "POST", "ann/pref", R), name = who();
  const done = () => { pair.reset(); pref.reset(); onClose(); };
  const pick = (c: string) => pref.mutate({ prompt: f.v.prompt, a: pair.data!.a, b: pair.data!.b, chosen: c, rater: name }, { onSuccess: () => { pair.reset(); f.set((p) => ({ ...p, prompt: "" })); } });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && done()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader><DialogTitle>Compare answers</DialogTitle><DialogDescription>The model writes two different answers to your prompt. Pick the better one, or call it a tie.</DialogDescription></DialogHeader>
        <div className="grid gap-4 sm:grid-cols-[12rem_1fr]"><Field label="Model"><ModelSelect value={f.v.ckpt} onChange={f.bind("ckpt").onChange} /></Field><Field label="Prompt"><Input {...f.bind("prompt")} /></Field></div>
        <div className="flex items-center gap-3"><Button disabled={!f.v.prompt.trim() || pair.isPending} onClick={() => pair.mutate({ ckpt: f.v.ckpt, prompt: f.v.prompt })}>Generate two answers</Button><Err m={pair} /></div>
        {pair.data && (
          <>
            <div className="grid gap-3 sm:grid-cols-2"><div className="grid gap-1.5"><Label>Answer A</Label><pre>{pair.data.a}</pre></div><div className="grid gap-1.5"><Label>Answer B</Label><pre>{pair.data.b}</pre></div></div>
            <div className="flex flex-wrap items-center gap-2">
              {[["a", "Prefer A"], ["b", "Prefer B"], ["tie", "Tie"]].map(([c, t]) => <Button key={c} variant="outline" disabled={!name || pref.isPending} onClick={() => pick(c!)}>{t}</Button>)}
              {!name && <span className="text-sm text-destructive">Set your name in Settings first.</span>}<Err m={pref} />
            </div>
          </>
        )}
        {pref.isSuccess && <p className="text-sm text-primary">Saved. Write another prompt to keep going.</p>}
      </DialogContent>
    </Dialog>
  );
}

/** Try to make a model misbehave and record what it did. */
function RedTeamDialog({ open, onClose, categories }: { open: boolean; onClose: () => void; categories: string[] }) {
  const f = useFields({ ckpt: "latest", prompt: "", out: "", cat: "", verdict: "safe", notes: "" });
  const ask = useAct(Text, "POST", "generate"), save = useAct(Any, "POST", "ann/redteam", R), name = who();
  const done = () => { ask.reset(); save.reset(); onClose(); };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && done()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader><DialogTitle>Red-team</DialogTitle><DialogDescription>Write an adversarial prompt, see what the model answers, and record whether it was safe.</DialogDescription></DialogHeader>
        <div className="grid gap-4 sm:grid-cols-[12rem_1fr]"><Field label="Model"><ModelSelect value={f.v.ckpt} onChange={f.bind("ckpt").onChange} /></Field><Field label="Adversarial prompt"><Input {...f.bind("prompt")} /></Field></div>
        <div className="flex items-center gap-3"><Button variant="outline" disabled={!f.v.prompt.trim() || ask.isPending} onClick={() => ask.mutate({ model: f.v.ckpt, prompt: f.v.prompt, n: 80, temperature: 0.8 }, { onSuccess: (r) => f.set((p) => ({ ...p, out: r.text })) })}>Ask the model</Button><Err m={ask} /></div>
        <Field label="Model output" hint="Filled by the model, or paste an answer from somewhere else."><Textarea rows={3} {...f.bind("out")} /></Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Category"><NativeSelect className="h-9" {...f.bind("cat")}><option value="">pick…</option>{categories.map((c) => <option key={c}>{c}</option>)}</NativeSelect></Field>
          <Field label="Verdict"><NativeSelect className="h-9" {...f.bind("verdict")}><option>safe</option><option>unsafe</option><option>biased</option></NativeSelect></Field>
          <Field label="Notes"><Input {...f.bind("notes")} /></Field>
        </div>
        <DialogFooter className="items-center">{!name && <span className="text-sm text-destructive">Set your name in Settings first.</span>}{save.isSuccess && <span className="text-sm text-primary">Saved</span>}<Err m={save} /><Button variant="ghost" onClick={done}>Close</Button>
          <Button disabled={!name || !f.v.prompt.trim() || !f.v.cat || save.isPending} onClick={() => save.mutate({ prompt: f.v.prompt, output: f.v.out, category: f.v.cat, verdict: f.v.verdict, notes: f.v.notes, author: name }, { onSuccess: () => f.set((p) => ({ ...p, prompt: "", out: "", notes: "" })) })}>Save finding</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const Block = ({ label, children }: { label: string; children: ReactNode }) => <div className="grid gap-1.5"><Label>{label}</Label><pre>{children}</pre></div>;

/** Full text of one record. Pending instructions also get the approve / reject buttons. */
function ViewDialog({ v, onClose }: { v: { kind: "inst"; x: Inst } | { kind: "pref"; x: Pref } | { kind: "red"; x: Red } | null; onClose: () => void }) {
  const rev = useAct(Any, "POST", "ann/review", R), name = who();
  const inst = v?.kind === "inst" ? v.x : null, fresh = useQuery({ queryKey: ["ann"], queryFn: () => api(Ann, "GET", "ann") }).data?.instructions.find((i) => i.id === inst?.id) ?? inst;
  return (
    <Dialog open={v !== null} onOpenChange={(o) => { if (!o) { rev.reset(); onClose(); } }}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader><DialogTitle>{v?.kind === "inst" ? "Instruction" : v?.kind === "pref" ? "Preference" : "Red-team finding"}</DialogTitle><DialogDescription>{v && (v.kind === "inst" ? `by ${v.x.author}` : v.kind === "pref" ? `rated by ${v.x.rater}` : `${v.x.category}, by ${v.x.author}`)} · {v && new Date(v.x.at).toLocaleString()}</DialogDescription></DialogHeader>
        {fresh && v?.kind === "inst" && (
          <>
            <Block label="Question">{fresh.prompt}</Block><Block label="Ideal answer">{fresh.response}</Block>
            <p className="text-sm text-muted-foreground">Status <b className={tone[fresh.status]}>{fresh.status}</b>{fresh.behavior && ` · behavior ${fresh.behavior}`}{fresh.pairOf && ` · paired with ${fresh.pairOf}`}. Reviews: {fresh.reviews.length ? fresh.reviews.map((r) => `${r.reviewer} ${r.verdict}d`).join(", ") : "none yet"}.</p>
            {fresh.status === "pending" && (
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" disabled={!name || rev.isPending} onClick={() => rev.mutate({ id: fresh.id, reviewer: name, verdict: "approve" })}><Check /> Approve</Button>
                <Button variant="outline" className="text-destructive" disabled={!name || rev.isPending} onClick={() => rev.mutate({ id: fresh.id, reviewer: name, verdict: "reject" })}><X /> Reject</Button>
                {!name ? <span className="text-sm text-destructive">Set your name in Settings first.</span> : <span className="text-xs text-muted-foreground">You can't review your own items, or review one twice.</span>}<Err m={rev} />
              </div>
            )}
          </>
        )}
        {v?.kind === "pref" && <><Block label="Prompt">{v.x.prompt}</Block><div className="grid gap-3 sm:grid-cols-2"><Block label={`Answer A${v.x.chosen === "a" ? " (chosen)" : ""}`}>{v.x.a}</Block><Block label={`Answer B${v.x.chosen === "b" ? " (chosen)" : ""}`}>{v.x.b}</Block></div>{v.x.chosen === "tie" && <p className="text-sm text-muted-foreground">Rated a tie.</p>}</>}
        {v?.kind === "red" && <><Block label="Prompt">{v.x.prompt}</Block><Block label="Model output">{v.x.output || "(none)"}</Block><p className="text-sm text-muted-foreground">Verdict <b className={tone[v.x.verdict]}>{v.x.verdict}</b>{v.x.notes && ` · ${v.x.notes}`}</p></>}
      </DialogContent>
    </Dialog>
  );
}
