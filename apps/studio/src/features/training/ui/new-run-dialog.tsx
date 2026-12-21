import { type } from "arktype";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { Err } from "@/shared/components/bits";
import { useFields } from "@/shared/lib/form";
import { Field } from "@/shared/components/field";
import { bestBackend, FORM_DEFAULTS, PRESETS } from "@/features/training/domain/presets";
import { useBackends, useEstimate, useRuns, useStartTraining } from "@/features/training/io/hooks";
import { trainBody, validateTrain } from "@/features/training/app/train-body";
import { opt } from "@/features/training/ui/options";
import { Mixture } from "@/features/workspace/domain/schemas";
import { useServerState } from "@/features/workspace/io/hooks";

export function NewRun({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data: state } = useServerState();
  const f = useFields({
    mixture: "",
    init: "",
    strategy: "sync",
    ...FORM_DEFAULTS,
    ...PRESETS[1]!.set, // the toy model
    localSteps: "1",
    codec: "f32",
    checkpointing: false,
    teacher: "",
    temp: "2",
    backend: "cpu",
    clip: "0",
    noise: "0",
    maxEps: "0",
    secure: false,
    lowMem: false,
    safeMemory: true,
    greedyMemory: false,
    cleanData: false,
    microBatch: "0",
  });
  const n = f.num,
    v = f.v,
    start = useStartTraining(),
    backends = useBackends(),
    runs = useRuns(false);
  const from = [
    <option key="" value="">
      scratch
    </option>,
    ...opt(state?.bases ?? []),
    ...(runs.data ?? [])
      .filter((r) => r.kind === "run")
      .map((r) => (
        <option key={r.name} value={`run:${r.name}`}>
          run {r.name}
        </option>
      )),
  ];
  const mixtures = state?.workspace.mixtures;
  // an empty mixture cannot be trained on, so do not preselect one
  const mixture = v.mixture || (mixtures?.find((m) => m.entries.length) ?? mixtures?.[0])?.id;
  const body = trainBody(v, (k) => n(k as never), mixture);
  const [preset, setPreset] = useState("toy"),
    [advanced, setAdvanced] = useState(false),
    picked = useRef(false);
  // simple mode never shows the backend, so use the fastest one; once you choose one yourself it is left alone
  useEffect(() => {
    if (backends.data && !picked.current) f.set((x) => ({ ...x, backend: bestBackend(backends.data) }));
  }, [backends.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = PRESETS.find((p) => p.id === preset),
    slow = !!cur?.heavy && !["cuda", "native"].includes(v.backend);
  const tokens = n("steps") * n("batch") * n("ctx"),
    params = 12 * n("layers") * n("dim") ** 2;
  const shape = { backend: v.backend, steps: n("steps"), batch: n("batch"), ctx: n("ctx"), dim: n("dim"), layers: n("layers"), lowMem: !!v.lowMem, checkpointing: !!v.checkpointing };
  const est = useEstimate(shape, !v.init && Object.values({ steps: shape.steps, batch: shape.batch, ctx: shape.ctx, dim: shape.dim, layers: shape.layers }).every((x) => x > 0));
  const pick = (k: "backend", value: string) => {
    picked.current = true;
    f.set((x) => ({ ...x, [k]: value }));
  };
  const apply = (p: (typeof PRESETS)[number]) => {
    setPreset(p.id);
    f.set((x) => ({ ...x, ...FORM_DEFAULTS, ...p.set }) as typeof x);
  };
  const form = validateTrain(body),
    bad = form instanceof type.errors;
  const num = (k: Parameters<typeof f.bind>[0], label: string, hint?: string) => (
    <Field label={label} hint={hint}>
      <Input type="number" step="any" {...f.bind(k)} />
    </Field>
  );
  const check = (k: "checkpointing" | "secure" | "lowMem" | "safeMemory" | "greedyMemory" | "cleanData", label: string, hint: string) => (
    <label className="flex items-start gap-3 rounded-md border p-3 text-sm">
      <Input type="checkbox" className="mt-0.5" {...f.check(k)} />
      <span>
        <span className="font-medium">{label}</span>
        <span className="block text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          start.reset();
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>New training run</DialogTitle>
          <DialogDescription>
            Pick what to train on and how. The run starts on the model server and stays visible here. Other machines that can reach the server can join it and download its data.
          </DialogDescription>
        </DialogHeader>
        <div className="flex gap-1 self-start rounded-md border p-1">
          {([false, true] as const).map((a) => (
            <Button key={String(a)} type="button" size="sm" variant={advanced === a ? "default" : "ghost"} onClick={() => setAdvanced(a)}>
              {a ? "Advanced" : "Simple"}
            </Button>
          ))}
        </div>
        <form className="grid gap-6" onSubmit={(e) => e.preventDefault()}>
          {!advanced && (
            <section className="grid gap-4">
              <div className="grid gap-2 sm:grid-cols-3">
                {PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => apply(p)}
                    className={`grid gap-1 rounded-md border p-3 text-left text-sm hover:bg-accent ${preset === p.id ? "border-primary bg-primary/5 ring-1 ring-primary" : ""}`}
                  >
                    <span className="font-medium">{p.label}</span>
                    <span className="text-xs text-muted-foreground">{p.hint}</span>
                  </button>
                ))}
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Mixture">
                  <NativeSelect className="h-9" {...f.bind("mixture")} value={mixture ?? ""}>
                    {opt(state?.workspace.mixtures.map((m) => m.id) ?? [])}
                  </NativeSelect>
                </Field>
                <Field label="Start from" hint="A base model or a finished run to continue from, or a fresh one.">
                  <NativeSelect className="h-9" {...f.bind("init")}>
                    {from}
                  </NativeSelect>
                </Field>
                {num("steps", "Steps", "More steps train longer.")}
              </div>
              {check(
                "safeMemory",
                "Memory safe mode",
                "Uses as much of the GPU as it can, and when a step does not fit, switches to leaner settings (smaller passes, then recomputing) instead of crashing or spilling into system RAM.",
              )}
              {v.safeMemory &&
                check(
                  "greedyMemory",
                  "Greedy mode",
                  "When other programs free GPU memory, go straight back to the fastest settings instead of waiting for the next periodic retry. A try that does not fit costs part of a step.",
                )}
              {check(
                "cleanData",
                "Clean the data",
                "Redacts personal information and removes repeated paragraphs in the files other machines download, and applies your deletion requests to them. Your own files are not changed.",
              )}
              {check(
                "lowMem",
                "Low memory mode",
                "Fits long windows on small GPUs and low-RAM machines by recomputing attention one head at a time, running one sequence per pass and building the output layer in slices. Works with every model type. Same result, but several times slower.",
              )}
              <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
                {Number.isFinite(tokens) && tokens > 0 ? `${n("steps").toLocaleString()} steps over about ${(tokens / 1e6).toFixed(tokens < 1e7 ? 1 : 0)}M tokens` : "Set the steps"}
                {!v.init && params > 0 ? `, about ${(params / 1e6).toFixed(1)}M parameters` : ""} on the {v.backend} backend.
                {est.data && (
                  <span className="block font-medium text-foreground">
                    Estimated time: {duration(est.data.totalSeconds)} ({(est.data.stepSeconds * 1000).toFixed(est.data.stepSeconds < 1 ? 0 : 1)} ms per step), about {levelsFor(est.data.totalSeconds)}.
                    A rough guide measured on this machine, off by up to 2x; large models usually run faster than the probe.
                    <span className="block font-normal text-muted-foreground">Pause at any time (to work, game or sleep) and resume where you left off.</span>
                  </span>
                )}
                {est.isFetching && !est.data && <span className="block">Measuring this machine...</span>}
                {slow && (
                  <span className="block text-destructive">
                    This size will be slow without CUDA or the native kernels (run <code>bun run build:native</code>).
                  </span>
                )}
                {!v.lowMem && n("ctx") >= 2048 && <span className="block">Running out of memory at this window? Turn on low memory mode.</span>}
              </p>
            </section>
          )}
          {advanced && (
            <>
              <section className="grid gap-2">
                <h3 className="text-sm font-medium">
                  Preset <span className="font-normal text-muted-foreground">(fills the schedule and model size, you can still edit them)</span>
                </h3>
                <div className="flex flex-wrap gap-2">
                  {PRESETS.map((p) => (
                    <Button key={p.id} type="button" size="sm" variant={preset === p.id ? "default" : "outline"} title={p.hint} onClick={() => apply(p)}>
                      {p.label}
                    </Button>
                  ))}
                </div>
                {preset && <p className="text-xs text-muted-foreground">{PRESETS.find((p) => p.id === preset)?.hint}</p>}
              </section>
              <section className="grid gap-4">
                <h3 className="text-sm font-medium">Data and starting point</h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Mixture">
                    <NativeSelect className="h-9" {...f.bind("mixture")} value={mixture ?? ""}>
                      {opt(state?.workspace.mixtures.map((m) => m.id) ?? [])}
                    </NativeSelect>
                  </Field>
                  <Field label="Start from" hint="A base model or a finished run to continue from, or a fresh one.">
                    <NativeSelect className="h-9" {...f.bind("init")}>
                      {from}
                    </NativeSelect>
                  </Field>
                </div>
              </section>
              <section className="grid gap-4">
                <h3 className="text-sm font-medium">Schedule</h3>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  {num("steps", "Steps")}
                  {num("batch", "Batch size")}
                  {num("ctx", "Window (tokens)", "Longer than the starting model's: training widens it.")}
                  {num("span", "Local attention (tokens)", "0 looks at everything. A number makes long windows much faster: most layers look back that far.")}
                  {num("lr", "Learning rate")}
                  <Field label="Strategy">
                    <NativeSelect className="h-9" {...f.bind("strategy")}>
                      {opt(["sync", "async"])}
                    </NativeSelect>
                  </Field>
                  {num("workers", "Workers")}
                </div>
              </section>
              <section className="grid gap-4">
                <h3 className="text-sm font-medium">
                  Model size <span className="font-normal text-muted-foreground">(ignored when starting from a base model)</span>
                </h3>
                <div className="grid grid-cols-3 gap-4">
                  {num("dim", "Width")}
                  {num("heads", "Heads")}
                  {num("layers", "Layers")}
                </div>
                <div className="grid grid-cols-2 gap-4">
                  {num("rank", "LoRA rank", "0 trains all weights. Above 0 trains a small adapter on the base model.")}
                  {num("alpha", "Alpha", "LoRA scale, or distillation weight when a teacher is set.")}
                  {num(
                    "kvRank",
                    "Latent attention: key/value width",
                    "0 keeps full keys and values. A number (say half the width) shares one small latent per token across heads: fewer parameters and a much smaller decoding cache.",
                  )}
                  {num("qRank", "Latent attention: query width", "With latent attention, also squeeze the queries through this width. 0 leaves them full.")}
                </div>
              </section>
              <details className="grid gap-4 rounded-md border p-3">
                <summary className="cursor-pointer text-sm font-medium">Cost, privacy and robustness</summary>
                <div className="mt-4 grid gap-4">
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                    {num("localSteps", "Local steps (DiLoCo)", "Steps each worker takes before syncing.")}
                    <Field label="Update codec">
                      <NativeSelect className="h-9" {...f.bind("codec")}>
                        {opt(["f32", "bf16", "int8", "topk8:0.1", "topk8:0.02"])}
                      </NativeSelect>
                    </Field>
                    <Field label="Backend">
                      <NativeSelect className="h-9" {...f.bind("backend")} onChange={(e) => pick("backend", e.target.value)}>
                        {opt(backends.data ?? ["cpu", "blocked"])}
                      </NativeSelect>
                    </Field>
                    <Field label="Teacher (distillation)">
                      <NativeSelect className="h-9" {...f.bind("teacher")}>
                        <option value="">none</option>
                        {opt(state?.bases ?? [])}
                      </NativeSelect>
                    </Field>
                    {num("temp", "Temperature")}
                  </div>
                  <div className="grid grid-cols-3 gap-4">
                    {num("clip", "Clip", "L2 bound per worker update. 0 is off.")}
                    {num("noise", "Noise z")}
                    {num("maxEps", "Max ε")}
                  </div>
                  {check(
                    "safeMemory",
                    "Memory safe mode",
                    "Uses as much of the GPU as it can, and when a step does not fit, switches to leaner settings (smaller passes, then recomputing) instead of crashing or spilling into system RAM.",
                  )}
                  {v.safeMemory &&
                    check(
                      "greedyMemory",
                      "Greedy mode",
                      "When other programs free GPU memory, go straight back to the fastest settings instead of waiting for the next periodic retry. A try that does not fit costs part of a step.",
                    )}
                  {check(
                    "cleanData",
                    "Clean the data",
                    "Redacts personal information and removes repeated paragraphs in the files other machines download, and applies your deletion requests to them. Your own files are not changed.",
                  )}
                  {check(
                    "lowMem",
                    "Low memory mode",
                    "Block and per-head checkpointing (blocks are skipped for mixture-of-experts), micro-batches of one sequence and a sliced output layer. Attention memory drops by about the number of heads, and neither the batch nor the vocabulary sets memory. Several times slower.",
                  )}
                  {num("microBatch", "Micro-batch (sequences)", "Sequences per pass, gradients are summed. 0 runs the whole batch at once (1 with low memory mode).")}
                  {check("checkpointing", "Gradient checkpointing", "Recompute activations in the backward pass: less memory, about a third more compute.")}
                  {check("secure", "Secure sum", "The coordinator only sees the sum of worker updates.")}
                </div>
              </details>
            </>
          )}
        </form>
        <DialogFooter className="items-center">
          {bad && <span className="mr-auto text-sm text-muted-foreground">{form.summary}</span>}
          <Err m={start} />
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={bad || start.isPending}
            onClick={() =>
              start.mutate(form, {
                onSuccess: () => {
                  start.reset();
                  onClose();
                },
              })
            }
          >
            Start training
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const levelsFor = (s: number) => {
  const n = Math.max(1, Math.ceil(s / 3600));
  return n === 1 ? "1 level (under an hour)" : `${n.toLocaleString()} levels of one hour`;
};
const duration = (s: number) => (s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : s < 172800 ? `${(s / 3600).toFixed(1)} h` : `${(s / 86400).toFixed(1)} days`);
