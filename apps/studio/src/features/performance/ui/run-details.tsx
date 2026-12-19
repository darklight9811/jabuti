import type { PerfRun } from "@/features/performance/domain/schemas";
import { megabytes } from "@/features/performance/helpers/format";

export function Details({ r }: { r: PerfRun }) {
  const rows: [string, string][] = [
    ["Strategy", r.strategy],
    ["Workers", String(r.workers)],
    ["Steps", String(r.steps)],
    ["Tokens per second", r.tokensPerSec.toFixed(0)],
    ["Time per step", `${r.stepMs.toFixed(0)} ms`],
    ["Verdict", r.verdict],
    ...(r.dropRate !== undefined ? [["Dropped updates", `${(r.dropRate * 100).toFixed(1)}%`] as [string, string]] : []),
    ...(r.bytes ? [["Network", `${megabytes(r.bytes.in)} in / ${megabytes(r.bytes.out)} out`] as [string, string]] : []),
  ];
  return (
    <div className="grid gap-4">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        {rows.map(([k, x]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="text-right font-medium">{x}</dd>
          </div>
        ))}
      </dl>
      {r.share && (
        <div className="grid gap-1.5">
          <span className="text-sm text-muted-foreground">Share of time</span>
          {Object.entries(r.share).map(([k, x]) => (
            <div key={k} className="flex items-center gap-2 text-sm">
              <span className="w-20 text-muted-foreground">{k}</span>
              <div className="h-3 rounded-sm bg-primary" style={{ width: `${Math.max(1, x * 70)}%` }} />
              <span className="tabular-nums">{(x * 100).toFixed(0)}%</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
