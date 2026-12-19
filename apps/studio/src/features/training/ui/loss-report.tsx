import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { MultiLine, palette } from "@/shared/components/charts";
import { download } from "@/shared/lib/api";
import { histogram, lossStats, stretches } from "@/features/training/helpers/loss-stats";
import { useLossHistory } from "@/features/training/io/hooks";

const n = (x: number) => x.toFixed(3);
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

/** How the loss of a finished run went: figures, the curve, how often each value showed up, and the CSV. */
export function LossReport({ name, onClose }: { name: string; onClose: () => void }) {
  const q = useLossHistory(name);
  const [lateOnly, setLateOnly] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Loss of {name}</DialogTitle>
          <DialogDescription>Lower is better. A run whose last stretch still improves would gain from more steps.</DialogDescription>
        </DialogHeader>
        {q.isPending && <p className="text-sm text-muted-foreground">Reading…</p>}
        {q.error && <p className="text-sm text-destructive">{q.error.message}</p>}
        {q.data && !q.data.length && <p className="text-sm text-muted-foreground">No loss was recorded.</p>}
        {!!q.data?.length && <Report losses={q.data} lateOnly={lateOnly} setLateOnly={setLateOnly} />}
        <Button variant="outline" className="justify-self-start" onClick={() => void download(`run/loss?name=${encodeURIComponent(name)}`, `${name}-loss.csv`)}>
          Download CSV
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function Report({ losses, lateOnly, setLateOnly }: { losses: number[]; lateOnly: boolean; setLateOnly: (v: boolean) => void }) {
  const s = lossStats(losses),
    parts = stretches(losses),
    bins = histogram(lateOnly ? losses.slice(Math.floor(losses.length / 2)) : losses),
    tallest = Math.max(...bins.map((b) => b.count));
  // the curve averaged into at most 400 points
  const per = Math.ceil(losses.length / 400),
    curve = stretches(losses, Math.ceil(losses.length / per)).map((x) => x.mean);
  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {(
          [
            ["Steps", s.steps.toLocaleString()],
            ["First", n(s.first)],
            ["Last", n(s.last)],
            ["Lowest", `${n(s.min)} (step ${s.minStep})`],
            ["Highest", n(s.max)],
            ["Mean", n(s.mean)],
            ["Median", n(s.median)],
            ["Std deviation", n(s.deviation)],
            ["8 in 10 between", `${n(s.p10)} and ${n(s.p90)}`],
            ["Last tenth", n(s.end)],
            ["Down from the first tenth", pct(s.drop)],
            ["Still improving by", pct(s.lateDrop)],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="rounded-md border px-3 py-2">
            <div className="text-xs text-muted-foreground">{k}</div>
            <div className="font-mono text-sm tabular-nums">{v}</div>
          </div>
        ))}
      </div>
      <MultiLine series={[{ name: "loss", color: palette[0]!, values: curve }]} label="loss" xLabel={per > 1 ? `steps ÷ ${per}` : "step"} />
      <section className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">How often each loss showed up</h3>
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <input type="checkbox" className="accent-primary" checked={lateOnly} onChange={(e) => setLateOnly(e.target.checked)} />
            Second half only (leaves out the warm-up)
          </label>
        </div>
        <div role="img" aria-label="Histogram of the loss" className="flex h-32 items-end gap-0.5">
          {bins.map((b) => (
            <div key={b.from} title={`${n(b.from)} to ${n(b.to)}: ${b.count} steps`} className="flex h-full flex-1 items-end">
              <div className="w-full rounded-t-sm bg-primary/70" style={{ height: `${b.count ? Math.max(2, (b.count / tallest) * 100) : 0}%` }} />
            </div>
          ))}
        </div>
        <div className="flex justify-between font-mono text-xs text-muted-foreground">
          <span>{n(bins[0]!.from)}</span>
          <span>{n(bins.at(-1)!.to)}</span>
        </div>
      </section>
      <section className="grid gap-1">
        <h3 className="text-sm font-medium">Progress, a tenth of the run at a time</h3>
        {parts.map((p) => (
          <div key={p.from} className="grid grid-cols-[9rem_1fr_4rem] items-center gap-2 text-xs">
            <span className="text-muted-foreground tabular-nums">
              steps {p.from} to {p.to}
            </span>
            <div className="h-2 rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary/70" style={{ width: `${(p.mean / Math.max(...parts.map((x) => x.mean))) * 100}%` }} />
            </div>
            <span className="text-right font-mono tabular-nums">{n(p.mean)}</span>
          </div>
        ))}
      </section>
    </>
  );
}
