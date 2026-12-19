import { useState, type ReactNode } from "react";
import { type } from "arktype";
import { Settings } from "lucide-react";
import { CopyButton } from "@/shared/components/copy-button";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { Label } from "@/shared/ui/label";
import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { Err } from "@/shared/components/bits";
import { palette } from "@/shared/components/charts";
import { useFields } from "@/shared/lib/form";
import { useDescribe, useParallelReport } from "@/features/datasets/io/hooks";
import { setLicense, setDedup, setNearDedup, removeSource } from "@/features/datasets/app/sources";
import { HfMark } from "@/features/datasets/ui/hf-mark";
import { Source, Tokenizer } from "@/features/workspace/domain/schemas";
import { useServerState, useSources } from "@/features/workspace/io/hooks";

/** One dataset's settings as a form: licence, dedup, tokenizer + inspect, remove. */
function SourceForm({ s, toks, onRemoved }: { s: Source; toks: string[]; onRemoved: () => void }) {
  const f = useFields({ tok: toks[0] ?? "text/bytes" });
  const desc = useDescribe(s.id, f.v.tok),
    par = useParallelReport(s.id);
  const top = desc.data?.top[0]?.n || 1;
  return (
    <form className="grid gap-5" onSubmit={(e) => e.preventDefault()}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Id">
          <Input value={s.id} readOnly disabled />
        </Field>
        <Field label="Kind">
          <Input value={`${s.modality} ${s.kind}`} readOnly disabled />
        </Field>
        <Field label={s.kind === "inline" ? "Text" : s.kind === "huggingface" ? "Dataset" : s.kind === "git" ? "Repository" : "Path"} className="sm:col-span-2">
          <Input value={s.path ?? s.url ?? s.text?.slice(0, 200) ?? (s.dataset ? `${s.dataset} (${s.config}/${s.split})` : "")} readOnly disabled />
        </Field>
        <Field label="Licence" hint={s.license ? undefined : "Missing: the release gate will block training on this."}>
          <Input key={s.license ?? ""} placeholder="e.g. CC-BY-4.0" defaultValue={s.license ?? ""} onBlur={(e) => setLicense(s.id, e.target.value)} />
        </Field>
        <Field label="Tokenizer">
          <NativeSelect className="h-9" {...f.bind("tok")}>
            {toks.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <label className="flex items-start gap-3 rounded-md border p-3 text-sm">
        <Input type="checkbox" className="mt-0.5" checked={!!s.dedup} onChange={(e) => setDedup(s.id, e.target.checked)} />
        <span>
          <span className="font-medium">Drop repeated paragraphs</span>
          <span className="block text-muted-foreground">Removes duplicate paragraphs when this dataset is read for training.</span>
        </span>
      </label>
      <Field label="Near-duplicate threshold" hint="0 = off. 0.8 also drops paragraphs that are 80% similar to one already kept (boilerplate, lightly edited copies).">
        <Input key={s.nearDedup ?? 0} type="number" min={0} max={1} step={0.05} defaultValue={s.nearDedup ?? 0} onBlur={(e) => setNearDedup(s.id, +e.target.value)} />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" onClick={() => desc.mutate(undefined)}>
          Inspect
        </Button>
        {s.kind === "parallel" && (
          <Button type="button" variant="outline" onClick={() => par.mutate(undefined)}>
            Alignment report
          </Button>
        )}
        <Err m={desc} />
        <Err m={par} />
        <Button type="button" variant="destructive" className="ml-auto" onClick={() => confirm(`Remove source ${s.id}? Its files stay on disk.`) && (removeSource(s.id), onRemoved())}>
          Remove source
        </Button>
      </div>
      {desc.data && (
        <div className="grid gap-2 rounded-md border bg-background/40 p-3">
          <div className="text-sm text-muted-foreground">
            {desc.data.samples} samples · {desc.data.tokens} tokens · {desc.data.distinct}/{desc.data.vocab} distinct
          </div>
          <pre>{desc.data.preview}</pre>
          <div className="flex items-center justify-between">
            <span className="text-sm text-muted-foreground">Most frequent tokens</span>
            <CopyButton text={desc.data.top.map((t) => t.id).join(" ")} label="Copy token ids" />
          </div>
          {desc.data.top.slice(0, 12).map((t) => (
            <div className="flex items-center gap-2" key={t.id}>
              <code className="w-16">{t.id}</code>
              <div className="h-3.5 rounded-sm" style={{ width: `${(t.n / top) * 60}%`, background: palette[0] }} />
              <span className="text-sm text-muted-foreground">{t.n}</span>
            </div>
          ))}
        </div>
      )}
      {par.data && (
        <div className="grid gap-2 rounded-md border bg-background/40 p-3">
          <div className="text-sm text-muted-foreground">
            {par.data.kept} of {par.data.total} pairs kept · dropped:{" "}
            {Object.entries(par.data.reasons)
              .map(([k, v]) => `${v} ${k}`)
              .join(", ") || "none"}
          </div>
          <pre>{par.data.dropped.map((d) => `${d.id}: ${d.reason}`).join("\n")}</pre>
        </div>
      )}
    </form>
  );
}

const Field = ({ label, hint, className, children }: { label: string; hint?: string; className?: string; children: ReactNode }) => (
  <div className={`grid gap-1.5 ${className ?? ""}`}>
    <Label>{label}</Label>
    {children}
    {hint && <p className="text-xs text-[#e6b35a]">{hint}</p>}
  </div>
);

/** Per-dataset "Config" button: that source's options (tokenizer, inspect, dedup, remove) in a dialog. */
export function ConfigButton({ id }: { id: string }) {
  const src = useSources(),
    { data: state } = useServerState();
  const [open, setOpen] = useState(false),
    s = src.find((x) => x.id === id);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" className="h-7 px-2" disabled={!s}>
          <Settings /> Config
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {id}
            {s && <HfMark kind={s.kind} origin={s.origin} />}
          </DialogTitle>
          <DialogDescription>Settings for this dataset.</DialogDescription>
        </DialogHeader>
        {s && <SourceForm s={s} toks={(state?.tokenizers ?? []).filter((t) => t.modality === s.modality).map((t) => t.id)} onRemoved={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}
