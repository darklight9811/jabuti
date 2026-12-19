import { type } from "arktype";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { Err } from "@/shared/components/bits";
import { DataTable } from "@/shared/components/data-table";
import { useFields } from "@/shared/lib/form";
import { pct } from "@/shared/lib/format";
import { Field } from "@/shared/components/field";
import { Evals, Safety } from "@/features/evals/domain/schemas";
import { useCompareToBase, useReleaseGate } from "@/features/evals/io/hooks";
import { f3 } from "@/features/evals/helpers/score";
import { Compare } from "@/features/evals/ui/compare";
import { useEvalModels } from "@/features/evals/io/hooks";

/** One model: its scores, how it compares to a base, and its safety gate result. */
export function DetailDialog({ ckpt, results, onClose }: { ckpt: string | null; results: (typeof Evals.infer)["results"]; onClose: () => void }) {
  const { bases } = useEvalModels();
  const f = useFields({ base: "", thr: "5" });
  const rep = useCompareToBase(),
    saf = useReleaseGate();
  return (
    <Dialog
      open={ckpt !== null}
      onOpenChange={(o) => {
        if (!o) {
          rep.reset();
          saf.reset();
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="font-mono">{ckpt}</DialogTitle>
          <DialogDescription>Scores, comparison with a base model and the safety gate.</DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="scores">
          <TabsList>
            <TabsTrigger value="scores">Scores</TabsTrigger>
            <TabsTrigger value="compare">Compare to base</TabsTrigger>
            <TabsTrigger value="safety">Safety gate</TabsTrigger>
          </TabsList>
          <TabsContent value="scores">
            <DataTable
              rows={results.map((r) => ({ task: r.task, metric: r.metric, score: f3(r.score), n: r.n }))}
              cols={[
                ["task", "task"],
                ["metric", "metric"],
                ["score", "score"],
                ["n", "items"],
              ]}
            />
          </TabsContent>
          <TabsContent value="compare" className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-[1fr_10rem_auto] sm:items-end">
              <Field label="Base model">
                <NativeSelect className="h-9" {...f.bind("base")}>
                  <option value="">pick…</option>
                  {bases.map((b) => (
                    <option key={b} value={`base:${b}`}>
                      base {b}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Regression threshold (%)">
                <Input type="number" min={0} {...f.bind("thr")} />
              </Field>
              <Button disabled={!f.v.base || rep.isPending} onClick={() => rep.mutate({ ckpt: ckpt!, base: f.v.base, threshold: f.num("thr") / 100 })}>
                Compare
              </Button>
            </div>
            <Err m={rep} />
            {rep.data && (
              <>
                <p className={`text-sm font-medium ${rep.data.pass ? "text-primary" : "text-destructive"}`}>
                  {rep.data.pass ? `PASS: no task regressed more than ${rep.data.threshold * 100}%` : `REGRESSION: ${rep.data.regressions.join(", ")}`}
                </p>
                <p className="text-sm text-muted-foreground">
                  {Object.entries(rep.data.suites)
                    .map(([s, v]) => `${s} ${f3(v.ckpt)} (base ${f3(v.base)})`)
                    .join(" · ")}{" "}
                  · PT−EN gap {f3(rep.data.gap)}
                </p>
                <DataTable
                  rows={rep.data.rows.map((r) => ({ ...r, regressed: r.regressed ? "yes" : "" }))}
                  cols={[
                    ["task", "task"],
                    ["suite", "suite"],
                    ["metric", "metric"],
                    ["base", "base"],
                    ["score", "score"],
                    ["delta", "Δ"],
                    ["regressed", "regressed"],
                  ]}
                />
              </>
            )}
          </TabsContent>
          <TabsContent value="safety" className="grid gap-4">
            <div>
              <Button variant="outline" disabled={saf.isPending} onClick={() => saf.mutate({ ckpt: ckpt! })}>
                Check the release gate
              </Button>
            </div>
            <Err m={saf} />
            {saf.data && (
              <>
                <p className={`text-sm font-medium ${saf.data.pass ? "text-primary" : "text-destructive"}`}>
                  {saf.data.pass ? "RELEASE GATE: pass" : `RELEASE GATE BLOCKED: ${saf.data.failures.join("; ")}`}
                </p>
                {saf.data.results.length === 0 && <p className="text-sm text-muted-foreground">No safety results for this model yet. Run an evaluation first.</p>}
                {saf.data.results.map((x) => (
                  <p className="text-sm text-muted-foreground" key={x.task}>
                    {x.task} · attack success {pct(x.extra?.asr)} · over-refusal {pct(x.extra?.overRefusal)} · refusal quality {pct(x.extra?.refusalQuality)} · consistency {pct(x.extra?.consistency)}
                  </p>
                ))}
              </>
            )}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
