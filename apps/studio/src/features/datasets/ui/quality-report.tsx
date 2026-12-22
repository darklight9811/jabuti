import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Err } from "@/shared/components/bits";
import { Score } from "@/features/datasets/ui/score";
import { useQuality, useSavedQuality } from "@/features/datasets/io/hooks";
import type { Quality } from "@/features/datasets/domain/schemas";

const percent = (v: number) => `${(v * 100).toFixed(v > 0 && v < 0.01 ? 1 : 0)}%`;

/** The quality tab of a text dataset: run the check, then what it found. */
export function QualityTab({ id }: { id: string }) {
  const quality = useQuality(id),
    saved = useSavedQuality(id),
    report = quality.data ?? saved.data?.report;
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" disabled={quality.isPending} onClick={() => quality.mutate(undefined)}>
          {quality.isPending ? "Checking..." : "Check quality"}
        </Button>
        <Err m={quality} />
      </div>
      {report && <QualityReport r={report} />}
    </div>
  );
}

/** What the quality check found: each measure, whether it is past its limit, and one sample that shows it. */
function QualityReport({ r }: { r: typeof Quality.infer }) {
  return (
    <div className="grid gap-3">
      <div className="flex items-baseline gap-2">
        <Score value={r.score} className="text-3xl font-semibold" />
        <span className="text-sm text-muted-foreground">Quality score, out of 100</span>
      </div>
      <div className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
        <span>{r.samples.toLocaleString()} samples checked</span>
        {r.truncated && <span>the first ones only</span>}
        <span>median {r.median.toLocaleString()} characters</span>
        <span translate="no">
          {Object.entries(r.languages)
            .sort((a, b) => b[1] - a[1])
            .map(([l, n]) => `${l} ${percent(n / r.samples)}`)
            .join(", ")}
        </span>
      </div>
      {r.checks.map((c) => (
        <div key={c.id} className="grid gap-1 rounded-md border p-3 text-sm">
          <div className="flex items-center gap-2">
            <span className="font-medium">{c.label}</span>
            <span className="tabular-nums">{percent(c.value)}</span>
            <Badge variant={c.bad ? "destructive" : "outline"} className="ml-auto">
              {c.bad ? "Problem" : "No problem"}
            </Badge>
          </div>
          {c.bad && <p className="text-muted-foreground">{c.hint}</p>}
          {c.bad && c.example && (
            <pre translate="no" className="whitespace-pre-wrap">
              {c.example}
            </pre>
          )}
        </div>
      ))}
    </div>
  );
}
