import { type } from "arktype";
import { GitCompare, RotateCcw, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { CopyButton } from "@/shared/components/copy-button";
import { PageHeader } from "@/features/shell/ui/page-header";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { NativeSelect } from "@/shared/ui/native-select";
import { Textarea } from "@/shared/ui/textarea";
import { Err } from "@/shared/components/bits";
import { Opts, Gen, GROUP_LABEL } from "@/features/generate/domain/schemas";
import { useGenerate } from "@/features/generate/io/hooks";
import { loadGenerate, saveOpts, saveHistory } from "@/features/generate/io/storage";
import { wrap, wrapped, modelLabel } from "@/features/generate/helpers/prompt";
import { Model } from "@/features/models/domain/schemas";
import { useModels } from "@/features/models/io/hooks";
import { useServerState } from "@/features/workspace/io/hooks";

const Range = ({ label, hint, ...p }: { label: string; hint: string } & React.ComponentProps<typeof Input>) => (
  <div className="grid gap-1.5">
    <div className="flex items-center justify-between">
      <Label>{label}</Label>
      <span className="text-xs tabular-nums text-muted-foreground">{p.value}</span>
    </div>
    <input type="range" className="accent-primary" {...p} />
    <p className="text-xs text-muted-foreground">{hint}</p>
  </div>
);

/** Try a model: write a prompt, get a continuation. Compare two models on the same prompt; your last runs are kept in this browser. */
export function GeneratePage() {
  const models = useModels(),
    training = useServerState().data?.training;
  const [init] = useState(loadGenerate),
    [o, setO] = useState(init.opts),
    [history, setHistory] = useState(init.history);
  const [model, setModel] = useState("latest"),
    [other, setOther] = useState(""),
    [shown, setShown] = useState<Gen | null>(null);
  useEffect(() => {
    saveOpts(o);
  }, [o]);
  useEffect(() => {
    saveHistory(history);
  }, [history]);
  const set = <K extends keyof Opts>(k: K, v: Opts[K]) => setO((p) => ({ ...p, [k]: v }));
  const run = useGenerate((results) => {
    const g = { id: Date.now(), at: Date.now(), prompt: o.prompt, opts: o, results };
    setShown(g);
    setHistory((h) => [g, ...h]);
  });
  const go = () => run.mutate({ models: [model, ...(other && other !== model ? [other] : [])], opts: o });
  const list = models.data ?? [];
  const options = (
    <>
      <option value="latest">latest run</option>
      {training && <option value="training">run in progress</option>}
      {(["run", "base", "adapter"] as const).map(
        (k) =>
          list.some((m) => m.kind === k) && (
            <optgroup key={k} label={GROUP_LABEL[k]}>
              {list
                .filter((m) => m.kind === k)
                .map((m) => (
                  <option key={m.kind + m.name} value={`${m.kind}:${m.name}`}>
                    {m.name}
                  </option>
                ))}
            </optgroup>
          ),
      )}
    </>
  );
  const reuse = (g: Gen) => {
    setO(g.opts);
    setModel(g.results[0]!.model);
    setOther(g.results[1]?.model ?? "");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const g = shown ?? history[0];
  return (
    <div className="space-y-6">
      <PageHeader crumbs={[{ label: "Generate" }]} title="Generate" description="Write a prompt and let a model continue it. Compare two models on the same prompt to see what training changed." />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card>
          <CardHeader>
            <CardTitle className="text-primary">Prompt</CardTitle>
            <CardDescription>A raw prompt is continued as plain text. Use the instruction format for models trained on instruction and answer pairs.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <Textarea
              rows={6}
              placeholder="Once upon a time…"
              value={o.prompt}
              onChange={(e) => set("prompt", e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && o.prompt.trim() && !run.isPending) go();
              }}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button disabled={run.isPending || !o.prompt.trim()} onClick={() => go()}>
                <Sparkles /> {run.isPending ? "Generating…" : other && other !== model ? "Compare" : "Generate"}
              </Button>
              <span className="text-xs text-muted-foreground">Ctrl+Enter</span>
              <Err m={run} />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-primary">Settings</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4">
            <div className="grid gap-1.5">
              <Label>Model</Label>
              <NativeSelect className="h-9" value={model} onChange={(e) => setModel(e.target.value)}>
                {options}
              </NativeSelect>
            </div>
            <div className="grid gap-1.5">
              <Label className="flex items-center gap-1.5">
                <GitCompare className="size-3.5" /> Compare with
              </Label>
              <NativeSelect className="h-9" value={other} onChange={(e) => setOther(e.target.value)}>
                <option value="">none</option>
                {options}
              </NativeSelect>
            </div>
            <div className="grid gap-1.5">
              <Label>Format</Label>
              <NativeSelect className="h-9" value={o.template} onChange={(e) => set("template", e.target.value as Opts["template"])}>
                <option value="raw">Raw text</option>
                <option value="instruction">Instruction → answer</option>
              </NativeSelect>
            </div>
            <Range label="Tokens" hint="How much to write." type="range" min={10} max={500} step={10} value={o.n} onChange={(e) => set("n", +e.target.value)} />
            <Range
              label="Temperature"
              hint="Lower is more predictable, higher is more varied. 0 is always the likeliest token."
              type="range"
              min={0}
              max={2}
              step={0.1}
              value={o.temperature}
              onChange={(e) => set("temperature", +e.target.value)}
            />
            <Range label="Top-k" hint="Only the k likeliest tokens can be picked. 0 means all." type="range" min={0} max={100} step={1} value={o.topK} onChange={(e) => set("topK", +e.target.value)} />
            <div className="grid gap-1.5">
              <Label>Seed</Label>
              <div className="flex gap-2">
                <Input type="number" placeholder="random" value={o.seed} onChange={(e) => set("seed", e.target.value)} />
                <Button variant="outline" size="icon" aria-label="Random seed" disabled={!o.seed} onClick={() => set("seed", "")}>
                  <RotateCcw />
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">The same seed and settings give the same text.</p>
            </div>
          </CardContent>
        </Card>
      </div>
      {g && (
        <section className="grid gap-3">
          <h2 className="text-sm font-semibold">Result</h2>
          <div className={g.results.length > 1 ? "grid gap-4 md:grid-cols-2" : ""}>
            {g.results.map((r) => (
              <Card key={r.model}>
                <CardHeader className="flex-row items-center justify-between gap-2 space-y-0">
                  <CardTitle className="text-base">{modelLabel(r.model)}</CardTitle>
                  <CopyButton text={wrapped(g) + r.text} />
                </CardHeader>
                <CardContent className="grid gap-3">
                  <pre className="max-h-96 overflow-auto whitespace-pre-wrap [color-scheme:dark]">
                    <span className="text-muted-foreground">{wrapped(g)}</span>
                    {r.text}
                  </pre>
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    <Badge variant="outline">{r.n} tokens</Badge>
                    <Badge variant="outline">{((r.n / Math.max(r.ms, 1)) * 1000).toFixed(0)} tokens/s</Badge>
                    <Badge variant="outline">{(r.ms / 1000).toFixed(1)} s</Badge>
                    {r.promptTokens > r.ctx && (
                      <Badge variant="outline" className="text-amber-500">
                        prompt cut to the last {r.ctx} tokens
                      </Badge>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>
      )}
      {history.length > 0 && (
        <section className="grid gap-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">
              Earlier <span className="font-normal text-muted-foreground">({history.length})</span>
            </h2>
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive hover:bg-destructive/15"
              onClick={() => {
                setHistory([]);
                setShown(null);
              }}
            >
              <Trash2 /> Clear
            </Button>
          </div>
          {history.map((x) => (
            <div key={x.id} className={`flex items-center gap-3 rounded-lg border px-3 py-2 ${x === g ? "border-primary/50" : ""}`}>
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setShown(x)}>
                <div className="truncate font-mono text-sm">{x.prompt}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {x.results.map((r) => modelLabel(r.model)).join(" vs ")} · {x.opts.n} tokens · temp {x.opts.temperature} · {new Date(x.at).toLocaleTimeString()}
                </div>
              </button>
              <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => reuse(x)}>
                <RotateCcw /> Reuse
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-destructive hover:bg-destructive/15"
                aria-label="Delete"
                onClick={() => {
                  setHistory((h) => h.filter((y) => y !== x));
                  if (shown === x) setShown(null);
                }}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
