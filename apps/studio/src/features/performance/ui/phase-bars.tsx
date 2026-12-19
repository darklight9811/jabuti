import { PHASE_COLORS } from "@/features/performance/domain/schemas";

export const Legend = () => (
  <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
    {Object.entries(PHASE_COLORS).map(([k, c]) => (
      <span key={k} className="flex items-center gap-1">
        <span className="size-2.5 rounded-sm" style={{ background: c }} />
        {k}
      </span>
    ))}
  </div>
);

/** One horizontal bar split by the phases a worker spent its time in. */
export function Bar({ label, values }: { label: string; values: Record<string, string | number> }) {
  const tot = Object.keys(PHASE_COLORS).reduce((a, k) => a + (Number(values[k]) || 0), 0) || 1;
  return (
    <div className="grid gap-1">
      <span className="text-sm text-muted-foreground">
        {label} ·{" "}
        {Object.keys(PHASE_COLORS)
          .map((k) => `${k} ${(((Number(values[k]) || 0) / tot) * 100).toFixed(0)}%`)
          .join(" · ")}
      </span>
      <div className="flex h-5 overflow-hidden rounded">
        {Object.keys(PHASE_COLORS).map((k) => (
          <div key={k} title={`${k} ${(Number(values[k]) || 0).toFixed(0)} ms`} style={{ width: `${((Number(values[k]) || 0) / tot) * 100}%`, background: PHASE_COLORS[k] }} />
        ))}
      </div>
    </div>
  );
}
