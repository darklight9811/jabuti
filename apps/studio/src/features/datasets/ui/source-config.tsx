import { confirmAsk } from "@/shared/components/dialogs";
import type { ReactNode } from "react";
import { type } from "arktype";
import { CopyButton } from "@/shared/components/copy-button";
import { Button } from "@/shared/ui/button";
import { Label } from "@/shared/ui/label";
import { Input } from "@/shared/ui/input";
import { Select } from "@/shared/ui/select";
import { Err } from "@/shared/components/bits";
import { palette } from "@/shared/components/charts";
import { useFields } from "@/shared/lib/form";
import { SyntheticFields } from "@/features/datasets/ui/synthetic-fields";
import { useDescribe, useParallelReport, useSaveSynthetic } from "@/features/datasets/io/hooks";
import { setLicense, setDedup, setNearDedup, removeSource } from "@/features/datasets/app/sources";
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
        {s.kind !== "synthetic" && (
          <Field label={s.kind === "inline" ? "Text" : s.kind === "huggingface" ? "Dataset" : s.kind === "git" ? "Repository" : "Path"} className="sm:col-span-2">
            <Input value={s.path ?? s.url ?? s.text?.slice(0, 200) ?? (s.dataset ? `${s.dataset} (${s.config}/${s.split})` : "")} readOnly disabled />
          </Field>
        )}
        <Field label="Licence" hint={s.license ? undefined : "Missing: the release gate will block training on this."}>
          <Input key={s.license ?? ""} placeholder="e.g. CC-BY-4.0" defaultValue={s.license ?? ""} onBlur={(e) => setLicense(s.id, e.target.value)} />
        </Field>
        <Field label="Tokenizer">
          <Select className="h-9" {...f.bind("tok")}>
            {toks.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </Select>
        </Field>
      </div>
      {s.kind === "synthetic" && <SyntheticCode s={s} />}
      <label className="flex items-start gap-3 text-sm">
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
        <Button type="button" variant="destructive" className="ml-auto" onClick={async () => (await confirmAsk(`Remove source ${s.id}? Its files stay on disk.`)) && (removeSource(s.id), onRemoved())}>
          Remove source
        </Button>
      </div>
      {desc.data && (
        <div className="grid gap-2 border-t pt-3">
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
        <div className="grid gap-2 border-t pt-3">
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

/** A synthetic dataset's code, editable. */
function SyntheticCode({ s }: { s: Source }) {
  const f = useFields({ code: s.code ?? "", count: String(s.count ?? 1) }),
    save = useSaveSynthetic();
  return (
    <div className="grid gap-3">
      <SyntheticFields code={f.v.code} count={f.v.count} onCode={(code) => f.set({ ...f.v, code })} onCount={(count) => f.set({ ...f.v, count })} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={save.isPending} onClick={() => save.mutate({ name: s.id, code: f.v.code, count: f.num("count"), replace: true })}>
          Save code
        </Button>
        {save.data && <span className="text-sm text-primary">Saved.</span>}
        <Err m={save} />
      </div>
    </div>
  );
}

const Field = ({ label, hint, className, children }: { label: string; hint?: string; className?: string; children: ReactNode }) => (
  <div className={`grid gap-1.5 ${className ?? ""}`}>
    <Label>{label}</Label>
    {children}
    {hint && <p className="text-xs text-[#e6b35a]">{hint}</p>}
  </div>
);

/** One dataset's settings: its options (licence, tokenizer, inspect, dedup, remove). */
export function SourceSettings({ id, onRemoved }: { id: string; onRemoved: () => void }) {
  const src = useSources(),
    { data: state } = useServerState(),
    s = src.find((x) => x.id === id);
  if (!s) return null;
  return <SourceForm s={s} toks={(state?.tokenizers ?? []).filter((t) => t.modality === s.modality).map((t) => t.id)} onRemoved={onRemoved} />;
}
