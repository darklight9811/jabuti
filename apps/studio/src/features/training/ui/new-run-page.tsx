import { type } from "arktype";
import { Building2, Check, Layers, Rocket, Scale, ToyBrick, Zap } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Slider } from "@/shared/ui/slider";
import { NativeSelect } from "@/shared/ui/native-select";
import { Err } from "@/shared/components/bits";
import { useFields } from "@/shared/lib/form";
import { Field } from "@/shared/components/field";
import { PageHeader } from "@/features/shell/ui/page-header";
import { bestBackend, FORM_DEFAULTS, PRESETS } from "@/features/training/domain/presets";
import { useBackends, useEstimate, useRuns, useStartTraining } from "@/features/training/io/hooks";
import { trainBody, validateTrain } from "@/features/training/app/train-body";
import { opt } from "@/features/training/ui/options";
import { useServerState } from "@/features/workspace/io/hooks";

/** One icon per kind of run, drawn on its card. */
const ICONS: Record<string, ReactNode> = {
  quick: <Zap />,
  toy: <ToyBrick />,
  balanced: <Scale />,
  advanced: <Rocket />,
  professional: <Building2 />,
  lora: <Layers />,
};

/** Model sizes the slider steps through: width, heads and layers that keep the shape sensible, from a toy to over a billion parameters. */
const SIZES = [
  { dim: 64, heads: 4, layers: 2 },
  { dim: 128, heads: 4, layers: 4 },
  { dim: 320, heads: 5, layers: 6 },
  { dim: 512, heads: 8, layers: 12 },
  { dim: 768, heads: 12, layers: 16 },
  { dim: 1024, heads: 16, layers: 24 },
  { dim: 1536, heads: 24, layers: 28 },
  { dim: 2048, heads: 32, layers: 32 },
].map((s) => ({ ...s, params: 12 * s.layers * s.dim ** 2 }));
const paramsText = (p: number) => (p >= 1e9 ? `${(p / 1e9).toFixed(1)}B` : `${(p / 1e6).toFixed(p < 1e7 ? 1 : 0)}M`);

/** Sliders over a logarithmic range: 0..1000 on the slider, `min`..`max` in the value. */
const POS = 1000;
const toPos = (v: number, min: number, max: number) => Math.round((POS * Math.log(Math.min(max, Math.max(min, v)) / min)) / Math.log(max / min));
const fromPos = (p: number, min: number, max: number) => min * (max / min) ** (p / POS);

/** Stops for the sliders that take whole, round values. */
const CTXS = [128, 256, 384, 512, 768, 1024, 1536, 2048, 3072, 4096, 6144, 8192, 12288, 16384];
const BATCHES = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64];
const nearest = (stops: number[], v: number) => stops.reduce((best, s, i) => (Math.abs(Math.log(s / v)) < Math.abs(Math.log(stops[best]! / v)) ? i : best), 0);

const STEPS = ["Goal", "Data", "Size and schedule", "Machine", "Review"] as const;

/** Starting a run, one question at a time: what to build, on what data, how big and how long, on which machine, then a last look. */
export function NewRun() {
  const { data: state } = useServerState(),
    go = useNavigate();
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
    idleMemory: false,
    cleanData: false,
    microBatch: "0",
  });
  const n = f.num,
    v = f.v,
    start = useStartTraining(),
    backends = useBackends(),
    runs = useRuns(false);
  const [step, setStep] = useState(0),
    [reached, setReached] = useState(0),
    [preset, setPreset] = useState("toy"),
    picked = useRef(false);
  const mixtures = state?.workspace.mixtures;
  // an empty mixture cannot be trained on, so do not preselect one
  const mixture = v.mixture || (mixtures?.find((m) => m.entries.length) ?? mixtures?.[0])?.id;
  const chosenMixture = mixtures?.find((m) => m.id === mixture);
  const body = trainBody(v, (k) => n(k as never), mixture);
  // the fastest backend, until you choose one yourself
  useEffect(() => {
    if (backends.data && !picked.current) f.set((x) => ({ ...x, backend: bestBackend(backends.data) }));
  }, [backends.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = PRESETS.find((p) => p.id === preset),
    slow = !!cur?.heavy && !["cuda", "native"].includes(v.backend);
  const tokens = n("steps") * n("batch") * n("ctx"),
    params = 12 * n("layers") * n("dim") ** 2;
  const shape = { backend: v.backend, steps: n("steps"), batch: n("batch"), ctx: n("ctx"), dim: n("dim"), layers: n("layers"), lowMem: !!v.lowMem, checkpointing: !!v.checkpointing };
  const canEstimate = !v.init && Object.values({ steps: shape.steps, batch: shape.batch, ctx: shape.ctx, dim: shape.dim, layers: shape.layers }).every((x) => x > 0);
  const est = useEstimate(shape, canEstimate),
    estData = canEstimate ? est.data : undefined;
  // what one step costs for this shape (steps do not change it): the training-time slider turns a time into steps with it
  const probe = useEstimate({ ...shape, steps: 1 }, canEstimate),
    lastStep = useRef<number>(undefined);
  if (probe.data) lastStep.current = probe.data.stepSeconds;
  const stepSeconds = probe.data?.stepSeconds ?? lastStep.current;
  const [pin, setPin] = useState<number | null>(null); // hours of training the steps follow, once the time slider is touched
  useEffect(() => {
    if (pin !== null && stepSeconds) f.set((x) => ({ ...x, steps: String(Math.min(5_000_000, Math.max(1, Math.round((pin * 3600) / stepSeconds)))) }));
  }, [pin, stepSeconds]); // eslint-disable-line react-hooks/exhaustive-deps
  const hours = pin ?? (estData ? estData.totalSeconds / 3600 : null);
  const setCtx = (i: number) => f.set((x) => ({ ...x, ctx: String(CTXS[i]) }));
  const setBatch = (i: number) => f.set((x) => ({ ...x, batch: String(BATCHES[i]) }));
  const sizeAt = SIZES.reduce((best, s, i) => (Math.abs(Math.log(s.params / params)) < Math.abs(Math.log(SIZES[best]!.params / params)) ? i : best), 0);
  const setSize = (i: number) => {
    const z = SIZES[i]!;
    f.set((x) => ({ ...x, dim: String(z.dim), heads: String(z.heads), layers: String(z.layers), kvRank: String(z.dim / 2) }));
  };
  const apply = (p: (typeof PRESETS)[number]) => {
    setPin(null);
    setPreset(p.id);
    f.set((x) => ({ ...x, ...FORM_DEFAULTS, ...p.set }) as typeof x);
  };
  const form = validateTrain(body),
    bad = form instanceof type.errors;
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
  const num = (k: Parameters<typeof f.bind>[0], label: string, hint?: string) => (
    <Field label={label} hint={hint}>
      <Input type="number" step="any" {...f.bind(k)} />
    </Field>
  );
  const check = (k: "checkpointing" | "secure" | "lowMem" | "safeMemory" | "greedyMemory" | "idleMemory" | "cleanData", label: string, hint: string) => (
    <label className="flex items-start gap-3 text-sm">
      <Input type="checkbox" className="mt-0.5" {...f.check(k)} />
      <span>
        <span className="font-medium">{label}</span>
        <span className="block text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
  const mixtureField = (
    <Field label="Mixture" hint="What the model reads: datasets and how much of each.">
      <NativeSelect className="h-9" {...f.bind("mixture")} value={mixture ?? ""}>
        {opt(mixtures?.map((m) => m.id) ?? [])}
      </NativeSelect>
    </Field>
  );
  const needsMixture = !chosenMixture || !chosenMixture.entries.length;
  /** Whether the step's answers allow moving on. */
  const ready = (s: number) => (s === 1 ? !needsMixture : true);
  const to = (s: number) => {
    setStep(s);
    setReached((r) => Math.max(r, s));
  };
  const summary = (
    <p className="text-sm text-muted-foreground">
      {Number.isFinite(tokens) && tokens > 0 ? `${n("steps").toLocaleString()} steps over about ${(tokens / 1e6).toFixed(tokens < 1e7 ? 1 : 0)}M tokens` : "Set the steps"}
      {!v.init && params > 0 ? `, about ${(params / 1e6).toFixed(1)}M parameters` : ""} on the {v.backend} backend.
    </p>
  );

  const panels: ReactNode[] = [
    // 1. goal
    <div key="goal" className="grid gap-4">
      <p className="text-sm text-muted-foreground">Pick a starting point. It fills in a model size and a schedule that fit the goal; you can change them in the next steps.</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => apply(p)}
            className={`grid content-start gap-1 rounded-lg p-4 text-left text-sm hover:bg-accent ${preset === p.id ? "bg-primary/10 ring-1 ring-primary" : "bg-muted/50"}`}
          >
            <span className="mb-1 grid size-9 place-items-center rounded-lg bg-primary/15 text-primary [&_svg]:size-5">{ICONS[p.id]}</span>
            <span className="flex items-center gap-2 font-medium">
              {p.label}
              {preset === p.id && <Check className="size-4 text-primary" />}
            </span>
            <span className="text-xs text-muted-foreground">{p.hint}</span>
          </button>
        ))}
      </div>
      <section className="grid gap-5 pt-2">
        <h3 className="text-sm font-medium">
          Fine-tune it <span className="font-normal text-muted-foreground">(the sliders move each other: a bigger model or a longer window means fewer steps in the same time)</span>
        </h3>
        <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
          <Knob label="Context window" value={`${n("ctx").toLocaleString()} tokens`} hint="How much text the model reads at once. Longer is more capable and slower, and needs more memory.">
            <Slider max={CTXS.length - 1} value={nearest(CTXS, n("ctx"))} onValueChange={setCtx} aria-label="Context window" />
          </Knob>
          <Knob
            label="Training time"
            value={hours ? duration(hours * 3600) : "measuring…"}
            hint={
              v.init
                ? "Time is estimated for new models only: you start from an existing one."
                : `Set how long to train: the steps follow${pin === null ? " once you move it" : ` (about ${n("steps").toLocaleString()} now)`}.`
            }
          >
            <Slider max={POS} disabled={!stepSeconds || !!v.init} value={hours ? toPos(hours, 1 / 60, 720) : 0} onValueChange={(p) => setPin(fromPos(p, 1 / 60, 720))} aria-label="Training time" />
          </Knob>
          <Knob
            label="Model size"
            value={`${paramsText(params)} parameters`}
            hint={v.init ? "Ignored when you start from an existing model." : "More parameters learn more, and take longer and more memory."}
          >
            <Slider max={SIZES.length - 1} disabled={!!v.init} value={sizeAt} onValueChange={setSize} aria-label="Model size" />
          </Knob>
          <Knob label="Batch size" value={`${n("batch")} sequences`} hint="Sequences per step. Bigger is steadier and uses more memory.">
            <Slider max={BATCHES.length - 1} value={nearest(BATCHES, n("batch"))} onValueChange={setBatch} aria-label="Batch size" />
          </Knob>
        </div>
        {summary}
        <p className="-mt-3 min-h-5 text-sm">
          {estData ? (
            <>
              <span className="font-medium">Estimated time: {duration(estData.totalSeconds)}</span> on this machine.
            </>
          ) : (
            <span className="text-muted-foreground">Measuring this machine…</span>
          )}
        </p>
      </section>
    </div>,
    // 2. data
    <div key="data" className="grid gap-5">
      <div className="grid gap-4 sm:grid-cols-2">
        {mixtureField}
        <Field label="Start from" hint="A base model or a finished run to continue from, or a fresh one.">
          <NativeSelect className="h-9" {...f.bind("init")}>
            {from}
          </NativeSelect>
        </Field>
      </div>
      {needsMixture && (
        <p className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          {mixtures?.length ? "This mixture has no datasets in it." : "There is no mixture yet."} Training needs data:{" "}
          <Link to="/mixtures" className="underline">
            set one up under Mixtures
          </Link>
          , then come back.
        </p>
      )}
      {preset === "lora" && !v.init && <p className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">A fine-tune adapts a base model: pick one under Start from.</p>}
      {check(
        "cleanData",
        "Clean the data",
        "Redacts personal information and removes repeated paragraphs in the files other machines download, and applies your deletion requests to them. Your own files are not changed.",
      )}
    </div>,
    // 3. size and schedule
    <div key="size" className="grid gap-6">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Field label="Steps" hint="More steps train longer.">
          <Input
            type="number"
            step="any"
            {...f.bind("steps")}
            onChange={(e) => {
              setPin(null);
              f.bind("steps").onChange(e);
            }}
          />
        </Field>
        {num("batch", "Batch size")}
        {num("ctx", "Window (tokens)", "Longer than the starting model's: training widens it.")}
        {num("lr", "Learning rate")}
      </div>
      {summary}
      <section className="grid gap-3">
        <h3 className="text-sm font-medium">
          Model size <span className="font-normal text-muted-foreground">{v.init ? "(taken from the model you start from)" : ""}</span>
        </h3>
        <div className={`grid grid-cols-3 gap-4 ${v.init ? "pointer-events-none opacity-40" : ""}`}>
          {num("dim", "Width")}
          {num("heads", "Heads")}
          {num("layers", "Layers")}
        </div>
      </section>
      <details className="grid gap-4">
        <summary className="cursor-pointer text-sm font-medium">More: adapters, latent attention, local attention</summary>
        <div className="mt-4 grid grid-cols-2 gap-4">
          {num("rank", "LoRA rank", "0 trains all weights. Above 0 trains a small adapter on the base model.")}
          {num("alpha", "Alpha", "LoRA scale, or distillation weight when a teacher is set.")}
          {num(
            "kvRank",
            "Latent attention: key/value width",
            "0 keeps full keys and values. A number (say half the width) shares one small latent per token across heads: fewer parameters and a much smaller decoding cache.",
          )}
          {num("qRank", "Latent attention: query width", "With latent attention, also squeeze the queries through this width. 0 leaves them full.")}
          {num("span", "Local attention (tokens)", "0 looks at everything. A number makes long windows much faster: most layers look back that far.")}
        </div>
      </details>
    </div>,
    // 4. machine
    <div key="machine" className="grid gap-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Backend" hint="The fastest one this machine has is chosen for you.">
          <NativeSelect
            className="h-9"
            {...f.bind("backend")}
            onChange={(e) => {
              picked.current = true;
              f.set((x) => ({ ...x, backend: e.target.value }));
            }}
          >
            {opt(backends.data ?? ["cpu", "blocked"])}
          </NativeSelect>
        </Field>
      </div>
      {slow && (
        <p className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          This size will be slow without CUDA or the native kernels (run <code>bun run build:native</code>).
        </p>
      )}
      <Group title="When memory runs short" hint="Other programs share the GPU. These keep the run alive instead of crashing or spilling into system RAM.">
        {check("safeMemory", "Memory safe mode", "Uses as much of the GPU as it can, and when a step does not fit, switches to leaner settings (smaller passes, then recomputing).")}
        {v.safeMemory &&
          check(
            "greedyMemory",
            "Greedy mode",
            "When other programs free GPU memory, go straight back to the fastest settings instead of waiting for the next periodic retry. A try that does not fit costs part of a step.",
          )}
      </Group>
      <Group title="Use less memory" hint="Slower, but long windows fit small GPUs and low-RAM machines.">
        {check(
          "lowMem",
          "Low memory mode",
          "Recomputes attention one head at a time, runs one sequence per pass and builds the output layer in slices. Works with every model type. Same result, several times slower.",
        )}
        {!v.lowMem && n("ctx") >= 2048 && <p className="text-sm text-muted-foreground">Running out of memory at this window? Turn on low memory mode.</p>}
        {check("checkpointing", "Gradient checkpointing", "Recompute activations in the backward pass: less memory, about a third more compute.")}
      </Group>
      <Group title="While you are away" hint="Share the machine with yourself: stay light while you use it, go fast while you do not.">
        {check(
          "idleMemory",
          "Idle mode",
          "Runs in low memory mode while you work. After 10 minutes without a key or mouse input on this machine it starts grabbing memory and runs at full speed; the next input takes it back to low memory.",
        )}
      </Group>
      <details className="grid gap-4">
        <summary className="cursor-pointer text-sm font-medium">Sharing the run with other machines, privacy and distillation</summary>
        <div className="mt-4 grid gap-4">
          <p className="text-sm text-muted-foreground">Other machines that can reach this server can join the run and download its data; these settings decide how their work is combined.</p>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <Field label="Strategy">
              <NativeSelect className="h-9" {...f.bind("strategy")}>
                {opt(["sync", "async"])}
              </NativeSelect>
            </Field>
            {num("workers", "Workers")}
            {num("localSteps", "Local steps (DiLoCo)", "Steps each worker takes before syncing.")}
            <Field label="Update codec">
              <NativeSelect className="h-9" {...f.bind("codec")}>
                {opt(["f32", "bf16", "int8", "topk8:0.1", "topk8:0.02"])}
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
          {num("microBatch", "Micro-batch (sequences)", "Sequences per pass, gradients are summed. 0 runs the whole batch at once (1 with low memory mode).")}
          {check("secure", "Secure sum", "The coordinator only sees the sum of worker updates.")}
        </div>
      </details>
    </div>,
    // 5. review
    <div key="review" className="grid gap-5">
      <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2">
        {(
          [
            ["Goal", cur?.label ?? "Custom"],
            ["Data", mixture ?? "none"],
            ["Start from", v.init || "scratch"],
            ["Model", v.init ? "from the starting model" : `${n("layers")} layers, width ${n("dim")}, ${n("heads")} heads${params > 0 ? ` (about ${(params / 1e6).toFixed(1)}M parameters)` : ""}`],
            ["Schedule", `${n("steps").toLocaleString()} steps, batch ${n("batch")}, window ${n("ctx")}, learning rate ${v.lr}`],
            ["Machine", `${v.backend} backend, ${v.workers} worker${n("workers") === 1 ? "" : "s"}`],
            [
              "Options",
              [v.safeMemory && "memory safe", v.lowMem && "low memory", v.checkpointing && "checkpointing", v.cleanData && "clean data", v.secure && "secure sum"].filter(Boolean).join(", ") || "none",
            ],
          ] as const
        ).map(([k, val]) => (
          <div key={k}>
            <dt className="text-xs tracking-widest text-muted-foreground uppercase">{k}</dt>
            <dd className="font-medium">{val}</dd>
          </div>
        ))}
      </dl>
      {summary}
      {estData && (
        <p className="text-sm">
          <span className="font-medium">Estimated time: {duration(estData.totalSeconds)}</span> ({(estData.stepSeconds * 1000).toFixed(estData.stepSeconds < 1 ? 0 : 1)} ms per step), about{" "}
          {levelsFor(estData.totalSeconds)}.
          <span className="block text-muted-foreground">
            A rough guide measured on this machine, off by up to 2x; large models usually run faster than the probe. Pause at any time (to work, game or sleep) and resume where you left off.
          </span>
        </p>
      )}
      {est.isFetching && !estData && <p className="text-sm text-muted-foreground">Measuring this machine...</p>}
      {slow && <p className="text-sm text-destructive">This size will be slow without CUDA or the native kernels.</p>}
      {bad && <p className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{form.summary}</p>}
      <Err m={start} />
    </div>,
  ];

  const last = step === STEPS.length - 1;
  return (
    <div className="mx-auto flex min-h-full max-w-4xl flex-col gap-8">
      <PageHeader
        crumbs={[{ label: "Training", to: "/training" }, { label: "New run" }]}
        title="New training run"
        description="Step by step: what to build, on what data, how big, and on which machine. The run starts on the model server and stays visible under Training."
      />
      <nav aria-label="Steps" className="flex flex-wrap items-center gap-x-2 gap-y-2 text-sm">
        {STEPS.map((label, i) => (
          <div key={label} className="flex items-center gap-2">
            <button
              type="button"
              disabled={i > reached}
              onClick={() => setStep(i)}
              aria-current={i === step ? "step" : undefined}
              className={`flex items-center gap-2 rounded-full py-1 pr-3 pl-1 disabled:cursor-not-allowed ${i === step ? "bg-primary/15 font-medium text-primary" : i <= reached ? "text-foreground hover:bg-accent" : "text-muted-foreground opacity-60"}`}
            >
              <span className={`grid size-6 place-items-center rounded-full text-xs ${i < step ? "bg-primary text-primary-foreground" : "ring-1 ring-current"}`}>
                {i < step ? <Check className="size-3.5" /> : i + 1}
              </span>
              {label}
            </button>
            {i < STEPS.length - 1 && <span className="hidden h-px w-6 bg-border sm:block" />}
          </div>
        ))}
      </nav>
      <section className="flex-1">{panels[step]}</section>
      <div className="sticky -bottom-4 z-10 -mb-4 flex items-center gap-2 border-t bg-background pt-3 pb-4 md:-bottom-6 md:-mb-6 md:pb-6">
        <Button variant="ghost" onClick={() => void go({ to: "/training" })}>
          Cancel
        </Button>
        <div className="ml-auto flex gap-2">
          <Button variant="outline" disabled={step === 0} onClick={() => setStep(step - 1)}>
            Back
          </Button>
          {last ? (
            <Button
              disabled={bad || start.isPending}
              onClick={() =>
                start.mutate(form, {
                  onSuccess: () => {
                    start.reset();
                    void go({ to: "/training" });
                  },
                })
              }
            >
              {start.isPending ? "Starting…" : "Start training"}
            </Button>
          ) : (
            <Button disabled={!ready(step)} onClick={() => to(step + 1)}>
              Next
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

const levelsFor = (s: number) => {
  const n = Math.max(1, Math.ceil(s / 3600));
  return n === 1 ? "1 level (under an hour)" : `${n.toLocaleString()} levels of one hour`;
};
const duration = (s: number) => (s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : s < 172800 ? `${(s / 3600).toFixed(1)} h` : `${(s / 86400).toFixed(1)} days`);

/** A slider with its name and current value above it and a hint below. */
const Knob = ({ label, value, hint, children }: { label: string; value: string; hint: string; children: ReactNode }) => (
  <div className="grid gap-2">
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <span className="font-medium">{label}</span>
      <span className="text-muted-foreground tabular-nums">{value}</span>
    </div>
    {children}
    <p className="min-h-8 text-xs text-muted-foreground">{hint}</p>
  </div>
);

/** A titled group of options. */
const Group = ({ title, hint, children }: { title: string; hint: string; children: ReactNode }) => (
  <fieldset className="grid gap-3 rounded-lg border p-4">
    <legend className="px-2 text-sm font-medium">{title}</legend>
    <p className="-mt-1 text-xs text-muted-foreground">{hint}</p>
    {children}
  </fieldset>
);
