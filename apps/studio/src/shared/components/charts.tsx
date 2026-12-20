import { defineChart, lineY } from "@tanstack/charts";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { Chart } from "@tanstack/charts/react";
import { useMemo } from "react";

export const palette = ["#3de8ff", "#34f5c5", "#a78bfa", "#e6b35a", "#ff6b8b", "#e6f4ff"];
export type Series = { name: string; color: string; values: (number | null)[] };

/** One or more lines over a shared x (step/round/peers). Nulls (NaN on the server) break nothing: they are skipped. */
export function MultiLine({ series, label, xLabel = "step", at }: { series: Series[]; label: string; xLabel?: string; /** the x of each point, when they are not 0, 1, 2… */ at?: number[] }) {
  const definition = useMemo(
    () =>
      defineChart({
        marks: series.map((s) =>
          lineY(
            s.values.flatMap((y, x) => (y == null ? [] : [{ x: at?.[x] ?? x, y }])),
            { x: "x", y: "y", stroke: s.color },
          ),
        ),
        scales: { x: { scale: scaleLinear, axis: { label: xLabel } }, y: { scale: scaleLinear, nice: true, grid: true, axis: { label } } },
      }),
    [series, label, xLabel, at],
  );
  const n = Math.max(0, ...series.map((s) => s.values.length));
  return n < 2 ? (
    <div className="text-sm text-muted-foreground">no data yet</div>
  ) : (
    <>
      <div className="text-sm text-muted-foreground">
        {series.map((s) => (
          <span key={s.name} style={{ color: s.color, marginRight: 10 }}>
            ● {s.name}
          </span>
        ))}
      </div>
      <Chart definition={definition} height={220} ariaLabel={label} />
    </>
  );
}

/** Loss (or any y) over steps. */
export const LineChart = ({ values, label, at }: { values: number[]; label: string; at?: number[] }) => {
  const series = useMemo(() => [{ name: label, color: palette[0]!, values }], [values, label]);
  return <MultiLine series={series} label={label} at={at} />;
};
