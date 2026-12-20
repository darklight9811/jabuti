import { type } from "arktype";
import { type ReactNode } from "react";
import { Settings } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { NativeSelect } from "@/shared/ui/native-select";
import { Err } from "@/shared/components/bits";
import { DataTable } from "@/shared/components/data-table";
import { palette } from "@/shared/components/charts";
import { useFields } from "@/shared/lib/form";
import { pct } from "@/shared/lib/format";
import { LANGS, TARGET_LANGS } from "@/features/mixtures/domain/schemas";
import { useRatios } from "@/features/mixtures/io/hooks";
import { tokenizerFor } from "@/features/mixtures/helpers/tokenizer";
import { editMixture } from "@/features/mixtures/app/mixtures";
import { Mixture, Tokenizer } from "@/features/workspace/domain/schemas";
import { sources } from "@/features/workspace/io/collections";
import { useServerState } from "@/features/workspace/io/hooks";

const Field = ({ label, children, className }: { label: string; children: ReactNode; className?: string }) => (
  <div className={`grid gap-1.5 ${className ?? ""}`}>
    <Label className="text-xs text-muted-foreground">{label}</Label>
    {children}
  </div>
);

/** Everything editable on one mixture: source weights (start -> end of training), language, tokenizer, targets and presets. */
export function MixtureForm({ m }: { m: Mixture }) {
  const { data: state } = useServerState(),
    toks = state?.tokenizers ?? [];
  const f = useFields({ add: "", preset: "" });
  const ratios = useRatios(m.id);
  const total = m.entries.reduce((n, e) => n + e.weight, 0) || 1,
    srcs = state?.workspace.sources ?? [];
  const edit = (fn: (d: Mixture) => void) => editMixture(m.id, fn);
  const langs = [...new Set([...Object.keys(m.targets ?? {}), ...Object.keys(ratios.data?.realized ?? {})])];
  return (
    <form className="grid gap-6" onSubmit={(e) => e.preventDefault()}>
      <section className="grid gap-2">
        <h3 className="text-sm font-medium">Sources</h3>
        <div className="flex h-6 overflow-hidden rounded [&>div]:overflow-hidden [&>div]:px-1.5 [&>div]:py-1 [&>div]:text-[11px] [&>div]:whitespace-nowrap [&>div]:text-black">
          {m.entries.map((e, i) => (
            <div key={e.source} style={{ width: `${(e.weight / total) * 100}%`, background: palette[i % 5] }}>
              {e.source} {((e.weight / total) * 100).toFixed(0)}%
            </div>
          ))}
        </div>
        {m.entries.length === 0 && <p className="text-sm text-muted-foreground">No sources yet. Add one below.</p>}
        {m.entries.map((e, i) => {
          const mod = srcs.find((s) => s.id === e.source)?.modality;
          return (
            <div className="grid gap-3 rounded-md border p-3" key={e.source}>
              <div className="flex items-center justify-between">
                <span className="font-mono text-sm font-medium">{e.source}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-destructive hover:bg-destructive/15"
                  onClick={() =>
                    edit((d) => {
                      d.entries.splice(i, 1);
                    })
                  }
                >
                  Remove
                </Button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={`Weight at start: ${e.weight}`}>
                  <Input
                    type="range"
                    className="w-full"
                    min={0}
                    max={10}
                    step={0.5}
                    value={e.weight}
                    onChange={(ev) =>
                      edit((d) => {
                        d.entries[i]!.weight = +ev.target.value;
                      })
                    }
                  />
                </Field>
                <Field label={`Weight at end (curriculum): ${e.weightEnd ?? e.weight}`}>
                  <Input
                    type="range"
                    className="w-full"
                    min={0}
                    max={10}
                    step={0.5}
                    value={e.weightEnd ?? e.weight}
                    onChange={(ev) =>
                      edit((d) => {
                        d.entries[i]!.weightEnd = +ev.target.value;
                      })
                    }
                  />
                </Field>
                <Field label="Language">
                  <NativeSelect
                    className="h-9"
                    value={e.lang ?? ""}
                    onChange={(ev) =>
                      edit((d) => {
                        d.entries[i]!.lang = ev.target.value || undefined;
                      })
                    }
                  >
                    <option value="">auto-detect</option>
                    {LANGS.map((l) => (
                      <option key={l}>{l}</option>
                    ))}
                  </NativeSelect>
                </Field>
                <Field label="Tokenizer">
                  <NativeSelect
                    className="h-9"
                    value={e.tokenizer}
                    onChange={(ev) =>
                      edit((d) => {
                        d.entries[i]!.tokenizer = ev.target.value;
                      })
                    }
                  >
                    {toks
                      .filter((t) => t.modality === mod)
                      .map((t) => (
                        <option key={t.id}>{t.id}</option>
                      ))}
                  </NativeSelect>
                </Field>
              </div>
            </div>
          );
        })}
        <div className="flex items-center gap-2">
          <NativeSelect className="h-9" {...f.bind("add")}>
            <option value="">Add a dataset…</option>
            {srcs
              .filter((s) => !m.entries.some((e) => e.source === s.id))
              .map((s) => (
                <option key={s.id}>{s.id}</option>
              ))}
          </NativeSelect>
          <Button
            type="button"
            variant="outline"
            disabled={!f.v.add}
            onClick={() => {
              const s = srcs.find((x) => x.id === f.v.add)!;
              edit((d) => {
                d.entries.push({ source: s.id, weight: 1, tokenizer: tokenizerFor(s.modality, toks, d.entries) });
              });
              f.set((p) => ({ ...p, add: "" }));
            }}
          >
            Add
          </Button>
        </div>
      </section>
      <section className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">Language targets</h3>
          <NativeSelect
            className="h-9"
            {...f.bind("preset")}
            onChange={(e) => {
              if (e.target.value)
                edit((d) => {
                  d.targets = { ...state!.presets[e.target.value]! };
                });
              f.set((p) => ({ ...p, preset: "" }));
            }}
          >
            <option value="">Apply a preset…</option>
            {Object.keys(state?.presets ?? {}).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </NativeSelect>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {TARGET_LANGS.map((l) => (
            <Field key={l + JSON.stringify(m.targets ?? {})} label={`${l} (0–1)`}>
              <Input
                placeholder="–"
                defaultValue={m.targets?.[l] ?? ""}
                onBlur={(e) => {
                  const v = parseFloat(e.target.value);
                  edit((d) => {
                    const t = { ...(d.targets ?? {}) };
                    if (isNaN(v)) delete t[l];
                    else t[l] = v;
                    d.targets = Object.keys(t).length ? t : undefined;
                  });
                }}
              />
            </Field>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <Button type="button" variant="outline" onClick={() => ratios.mutate(undefined)}>
            Measure realized ratios
          </Button>
          <Err m={ratios} />
        </div>
        {ratios.data && (
          <DataTable
            rows={langs.map((l) => ({ language: l, target: pct(ratios.data!.targets?.[l]), realized: pct(ratios.data!.realized[l]) }))}
            cols={[
              ["language", "language"],
              ["target", "target"],
              ["realized", "realized"],
            ]}
          />
        )}
      </section>
    </form>
  );
}

/** Per-mixture "Settings" button: the form above in a dialog. */
export function MixtureSettings({ m }: { m: Mixture }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" className="h-7 px-2">
          <Settings /> Settings
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="font-mono">{m.id}</DialogTitle>
          <DialogDescription>How much of each source the model sees, and the language ratios you are aiming for.</DialogDescription>
        </DialogHeader>
        <MixtureForm m={m} />
      </DialogContent>
    </Dialog>
  );
}
