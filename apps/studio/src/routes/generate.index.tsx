import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/page-header";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { Eye, Sparkles, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CopyButton } from "@/components/copy-button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { stateQuery } from "../lib/db";
import { Err, useAct, useFields } from "../lib/ui";

export const Route = createFileRoute("/generate/")({ component: Generate });

const Out = type({ text: "string" });
type Gen = { id: number; model: string; prompt: string; text: string; n: number; temperature: number };
let seq = 0;

const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <div className="grid gap-1.5"><Label>{label}</Label>{children}{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>;

/** Try a model: write a prompt, get a continuation. Results of this visit are listed below. */
function Generate() {
  const { data } = useQuery(stateQuery());
  const f = useFields({ model: "latest", prompt: "the ", n: "80", temperature: "0.8" });
  const [history, setHistory] = useState<Gen[]>([]), [viewing, setViewing] = useState<Gen | null>(null);
  const run = useAct(Out, "POST", "generate");
  const go = () => run.mutate({ model: f.v.model, prompt: f.v.prompt, n: f.num("n"), temperature: f.num("temperature") }, { onSuccess: (r) => setHistory((h) => [{ id: ++seq, model: f.v.model, prompt: f.v.prompt, text: r.text, n: f.num("n"), temperature: f.num("temperature") }, ...h]) });
  const last = history[0];
  return (
    <div className="space-y-6">
      <PageHeader crumbs={[{ label: "Generate" }]} title="Generate" description={"Write a prompt and let a model continue it."} />
      <Card>
        <CardHeader><CardTitle className="text-primary">New generation</CardTitle><CardDescription>Lower temperature is more predictable, higher is more varied.</CardDescription></CardHeader>
        <CardContent className="grid gap-4">
          <Field label="Prompt"><Textarea rows={4} {...f.bind("prompt")} /></Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Model"><NativeSelect className="h-9" {...f.bind("model")}>
              <option value="latest">latest run</option>
              {data?.adapters.map((a) => <option key={a.name} value={`adapter:${a.name}`}>adapter {a.name}</option>)}
              {data?.runs.map((r) => <option key={r} value={`run:${r}`}>run {r}</option>)}
              {data?.bases.map((b) => <option key={b} value={`base:${b}`}>base {b}</option>)}
            </NativeSelect></Field>
            <Field label="Tokens"><Input type="number" min={1} max={2000} {...f.bind("n")} /></Field>
            <Field label="Temperature"><Input type="number" min={0} max={2} step={0.1} {...f.bind("temperature")} /></Field>
          </div>
          <div className="flex items-center gap-3"><Button disabled={run.isPending || !f.v.prompt} onClick={go}><Sparkles /> {run.isPending ? "Generating…" : "Generate"}</Button><Err m={run} /></div>
          {last && (
            <div className="grid gap-1.5">
              <div className="flex items-center justify-between"><Label>Result</Label><CopyButton text={last.prompt + last.text} /></div>
              <pre><span className="text-muted-foreground">{last.prompt}</span>{last.text}</pre>
            </div>
          )}
        </CardContent>
      </Card>
      {history.length > 0 && (
        <Table>
          <TableHeader><TableRow><TableHead className="w-full">Prompt</TableHead><TableHead>Model</TableHead><TableHead className="hidden text-right sm:table-cell">Tokens</TableHead><TableHead className="hidden text-right sm:table-cell">Temp</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>{history.map((g) => (
            <TableRow key={g.id}>
              <TableCell className="max-w-0 truncate font-mono">{g.prompt}</TableCell>
              <TableCell className="whitespace-nowrap text-muted-foreground">{g.model}</TableCell>
              <TableCell className="hidden text-right tabular-nums sm:table-cell">{g.n}</TableCell>
              <TableCell className="hidden text-right tabular-nums sm:table-cell">{g.temperature}</TableCell>
              <TableCell className="w-px"><div className="flex items-center justify-end gap-1">
                <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setViewing(g)}><Eye /> View</Button>
                <Button size="sm" variant="ghost" className="h-7 px-2 text-destructive hover:bg-destructive/15" onClick={() => setHistory((h) => h.filter((x) => x.id !== g.id))}><Trash2 /> Delete</Button>
              </div></TableCell>
            </TableRow>
          ))}</TableBody>
        </Table>
      )}
      <Dialog open={viewing !== null} onOpenChange={(o) => !o && setViewing(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader><DialogTitle>Generation</DialogTitle><DialogDescription>{viewing && `${viewing.model} · ${viewing.n} tokens · temperature ${viewing.temperature}`}</DialogDescription></DialogHeader>
          {viewing && <><pre><span className="text-muted-foreground">{viewing.prompt}</span>{viewing.text}</pre><div><CopyButton text={viewing.prompt + viewing.text} /></div></>}
        </DialogContent>
      </Dialog>
    </div>
  );
}
