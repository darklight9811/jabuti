import { FORM_DEFAULTS } from "@/features/training/domain/presets";
import { type } from "arktype";
import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { Err } from "@/shared/components/bits";
import { useFields } from "@/shared/lib/form";
import { Field } from "@/shared/components/field";
import { PRESETS } from "@/features/training/domain/presets";
import { useBackends, useStartTraining } from "@/features/training/io/hooks";
import { trainBody, validateTrain } from "@/features/training/app/train-body";
import { opt } from "@/features/training/ui/options";
import { Mixture } from "@/features/workspace/domain/schemas";
import { useServerState } from "@/features/workspace/io/hooks";

export function NewRun({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data: state } = useServerState();
  const f = useFields({
    mixture: "", init: "", strategy: "sync", steps: "200", workers: "2", batch: "8", ctx: "64", dim: "64", heads: "4", layers: "2", lr: "0.003", rank: "0", alpha: "",
    localSteps: "1", codec: "f32", checkpointing: false, teacher: "", temp: "2", backend: "cpu", clip: "0", noise: "0", maxEps: "0", secure: false, viaChunks: false,
  });
  const n = f.num, v = f.v, start = useStartTraining(), backends = useBackends();
  const mixture = v.mixture || state?.workspace.mixtures[0]?.id;
  const body = trainBody(v, (k) => n(k as never), mixture);
  const [preset, setPreset] = useState("");
  const apply = (p: (typeof PRESETS)[number]) => { setPreset(p.id); f.set((x) => ({ ...x, ...FORM_DEFAULTS, ...p.set }) as typeof x); };
  const form = validateTrain(body), bad = form instanceof type.errors;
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
                <Field label="Backend"><NativeSelect className="h-9" {...f.bind("backend")}>{opt(backends.data ?? ["cpu", "blocked"])}</NativeSelect></Field>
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
