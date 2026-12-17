import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/page-header";
import { GossipSwarm } from "@/components/gossip-swarm";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { Plus, Square, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "../lib/api";
import { stateQuery } from "../lib/db";
import { Job, Ok, TrainForm } from "../lib/schemas";
import { Err, LineChart, useAct, useFields } from "../lib/ui";

export const Route = createFileRoute("/training/")({ component: Training });

const Runs = type({ name: "string", kind: "'run' | 'adapter'", bytes: "number", at: "number" }).array();
const R = [["job"], ["perf"], ["runs"]];
const mb = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const opt = (xs: string[]) => xs.map((x) => <option key={x}>{x}</option>);

const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <div className="grid gap-1.5"><Label>{label}</Label>{children}{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>;

/** Training: the run in progress, the finished runs, and a form to start a new one. */
function Training() {
  const { data: job } = useQuery({ queryKey: ["job"], queryFn: () => api(Job, "GET", "job"), refetchInterval: 1000 });
  const runs = useQuery({ queryKey: ["runs"], queryFn: () => api(Runs, "GET", "runs"), refetchOnMount: "always", refetchInterval: job && !job.done ? 3000 : false });
  const [starting, setStarting] = useState(false);
  const stop = useAct(Ok, "POST", "stop", R), del = useAct(Ok, "DELETE", (b: { name: string; kind: string }) => `run?kind=${b.kind}&name=${encodeURIComponent(b.name)}`, [["runs"]]);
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
              <TableCell className="text-right whitespace-nowrap text-muted-foreground tabular-nums">{mb(r.bytes)}</TableCell>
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

/** The training form: model, schedule, and the cost / privacy options most runs leave alone. */
/** Starting points for the form: each sets the size and schedule fields, everything else goes back to the defaults. */
const PRESETS: { id: string; label: string; hint: string; set: Record<string, string | boolean> }[] = [
  { id: "quick", label: "Quick run", hint: "A minute: checks that everything works", set: { steps: "20", batch: "4", ctx: "32", dim: "32", heads: "2", layers: "1", lr: "0.003" } },
  { id: "small", label: "Small model", hint: "64 wide, 2 layers", set: { steps: "500", batch: "8", ctx: "64", dim: "64", heads: "4", layers: "2", lr: "0.003" } },
  { id: "medium", label: "Medium model", hint: "128 wide, 4 layers", set: { steps: "2000", batch: "16", ctx: "128", dim: "128", heads: "4", layers: "4", lr: "0.002" } },
  { id: "large", label: "Large model", hint: "256 wide, 6 layers: slow on CPU", set: { steps: "5000", batch: "16", ctx: "256", dim: "256", heads: "8", layers: "6", lr: "0.001", checkpointing: true } },
  { id: "lora", label: "Fine-tune (LoRA)", hint: "Small adapter on a base model: pick one under Start from", set: { steps: "300", batch: "8", ctx: "128", lr: "0.0003", rank: "8", alpha: "16" } },
];
const DEFAULTS = { steps: "200", workers: "2", batch: "8", ctx: "64", dim: "64", heads: "4", layers: "2", lr: "0.003", rank: "0", alpha: "", checkpointing: false };

function NewRun({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data: state } = useQuery(stateQuery());
  const f = useFields({
    mixture: "", init: "", strategy: "sync", steps: "200", workers: "2", batch: "8", ctx: "64", dim: "64", heads: "4", layers: "2", lr: "0.003", rank: "0", alpha: "",
    localSteps: "1", codec: "f32", checkpointing: false, teacher: "", temp: "2", backend: "cpu", clip: "0", noise: "0", maxEps: "0", secure: false, viaChunks: false,
  });
  const n = f.num, v = f.v, start = useAct(Ok, "POST", "train", R);
  const mixture = v.mixture || state?.workspace.mixtures[0]?.id;
  const body = {
    mixture, strategy: v.strategy, steps: n("steps"), workers: n("workers"), batch: n("batch"), ctx: n("ctx"), dim: n("dim"), heads: n("heads"), layers: n("layers"), lr: n("lr"), rank: n("rank"),
    localSteps: n("localSteps"), codec: v.codec, checkpointing: v.checkpointing, temp: n("temp"), backend: v.backend, clip: n("clip"), noise: n("noise"), maxEps: n("maxEps"), secure: v.secure, viaChunks: v.viaChunks,
    ...(v.init ? { init: v.init } : {}), ...(v.teacher ? { teacher: v.teacher } : {}), ...(v.alpha ? { alpha: n("alpha") } : {}), // alpha is the LoRA alpha with a rank, the distillation weight with a teacher
  };
  const [preset, setPreset] = useState("");
  const apply = (p: (typeof PRESETS)[number]) => { setPreset(p.id); f.set((x) => ({ ...x, ...DEFAULTS, ...p.set }) as typeof x); };
  const form = TrainForm(body), bad = form instanceof type.errors;
  const num = (k: Parameters<typeof f.bind>[0], label: string, hint?: string) => <Field label={label} hint={hint}><Input type="number" step="any" {...f.bind(k)} /></Field>;
  const check = (k: "checkpointing" | "secure" | "viaChunks", label: string, hint: string) => (
    <label className="flex items-start gap-3 rounded-md border p-3 text-sm"><Input type="checkbox" className="mt-0.5" {...f.check(k)} /><span><span className="font-medium">{label}</span><span className="block text-muted-foreground">{hint}</span></span></label>
  );
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { start.reset(); onClose(); } }}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader><DialogTitle>New training run</DialogTitle><DialogDescription>Pick what to train on and how. The run starts on the model server and stays visible here.</DialogDescription></DialogHeader>
        <form className="grid gap-6" onSubmit={(e) => e.preventDefault()}>
          <section className="grid gap-2">
            <h3 className="text-sm font-medium">Preset <span className="font-normal text-muted-foreground">(fills the schedule and model size, you can still edit them)</span></h3>
            <div className="flex flex-wrap gap-2">{PRESETS.map((p) => <Button key={p.id} type="button" size="sm" variant={preset === p.id ? "default" : "outline"} title={p.hint} onClick={() => apply(p)}>{p.label}</Button>)}</div>
            {preset && <p className="text-xs text-muted-foreground">{PRESETS.find((p) => p.id === preset)?.hint}</p>}
          </section>
          <section className="grid gap-4">
            <h3 className="text-sm font-medium">Data and starting point</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Mixture"><NativeSelect className="h-9" {...f.bind("mixture")} value={mixture ?? ""}>{opt(state?.workspace.mixtures.map((m) => m.id) ?? [])}</NativeSelect></Field>
              <Field label="Start from" hint="A base model to continue from, or a fresh one."><NativeSelect className="h-9" {...f.bind("init")}><option value="">scratch</option>{opt(state?.bases ?? [])}</NativeSelect></Field>
            </div>
          </section>
          <section className="grid gap-4">
            <h3 className="text-sm font-medium">Schedule</h3>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              {num("steps", "Steps")}{num("batch", "Batch size")}{num("ctx", "Window (tokens)")}{num("lr", "Learning rate")}
              <Field label="Strategy"><NativeSelect className="h-9" {...f.bind("strategy")}>{opt(["sync", "async"])}</NativeSelect></Field>{num("workers", "Workers")}
            </div>
          </section>
          <section className="grid gap-4">
            <h3 className="text-sm font-medium">Model size <span className="font-normal text-muted-foreground">(ignored when starting from a base model)</span></h3>
            <div className="grid grid-cols-3 gap-4">{num("dim", "Width")}{num("heads", "Heads")}{num("layers", "Layers")}</div>
            <div className="grid grid-cols-2 gap-4">{num("rank", "LoRA rank", "0 trains all weights. Above 0 trains a small adapter on the base model.")}{num("alpha", "Alpha", "LoRA scale, or distillation weight when a teacher is set.")}</div>
          </section>
          <details className="grid gap-4 rounded-md border p-3">
            <summary className="cursor-pointer text-sm font-medium">Cost, privacy and robustness</summary>
            <div className="mt-4 grid gap-4">
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                {num("localSteps", "Local steps (DiLoCo)", "Steps each worker takes before syncing.")}
                <Field label="Update codec"><NativeSelect className="h-9" {...f.bind("codec")}>{opt(["f32", "bf16", "int8", "topk8:0.1", "topk8:0.02"])}</NativeSelect></Field>
                <Field label="Backend"><NativeSelect className="h-9" {...f.bind("backend")}>{opt(["cpu", "blocked"])}</NativeSelect></Field>
                <Field label="Teacher (distillation)"><NativeSelect className="h-9" {...f.bind("teacher")}><option value="">none</option>{opt(state?.bases ?? [])}</NativeSelect></Field>{num("temp", "Temperature")}
              </div>
              <div className="grid grid-cols-3 gap-4">{num("clip", "Clip", "L2 bound per worker update. 0 is off.")}{num("noise", "Noise z")}{num("maxEps", "Max ε")}</div>
              {check("checkpointing", "Gradient checkpointing", "Recompute activations in the backward pass: less memory, about a third more compute.")}
              {check("secure", "Secure sum", "The coordinator only sees the sum of worker updates.")}
              {check("viaChunks", "Via chunk store", "Workers fetch the base model and datasets by hash from this node.")}
            </div>
          </details>
        </form>
        <DialogFooter className="items-center">{bad && <span className="mr-auto text-sm text-muted-foreground">{form.summary}</span>}<Err m={start} />
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={bad || start.isPending} onClick={() => start.mutate(form, { onSuccess: () => { start.reset(); onClose(); } })}>Start training</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
