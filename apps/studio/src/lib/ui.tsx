import { defineChart, lineY } from "@tanstack/charts";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { Chart } from "@tanstack/charts/react";
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { type } from "arktype";
import { useMemo, useState, type ReactNode } from "react";
import { api } from "./api";
import { Loader2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const palette = ["#3de8ff", "#34f5c5", "#a78bfa", "#e6b35a", "#ff6b8b", "#e6f4ff"];
export type Series = { name: string; color: string; values: (number | null)[] };

/** One or more lines over a shared x (step/round/peers). Nulls (NaN on the server) break nothing: they are skipped. */
export function MultiLine({ series, label, xLabel = "step" }: { series: Series[]; label: string; xLabel?: string }) {
  const definition = useMemo(() => defineChart({
    marks: series.map((s) => lineY(s.values.flatMap((y, x) => (y == null ? [] : [{ x, y }])), { x: "x", y: "y", stroke: s.color })),
    scales: { x: { scale: scaleLinear, axis: { label: xLabel } }, y: { scale: scaleLinear, nice: true, grid: true, axis: { label } } },
  }), [series, label, xLabel]);
  const n = Math.max(0, ...series.map((s) => s.values.length));
  return n < 2 ? <div className="text-sm text-muted-foreground">no data yet</div> : (
    <>
      <div className="text-sm text-muted-foreground">{series.map((s) => <span key={s.name} style={{ color: s.color, marginRight: 10 }}>● {s.name}</span>)}</div>
      <Chart definition={definition} height={220} ariaLabel={label} />
    </>
  );
}

/** Loss (or any y) over steps. */
export const LineChart = ({ values, label }: { values: number[]; label: string }) => {
  const series = useMemo(() => [{ name: label, color: palette[0]!, values }], [values, label]);
  return <MultiLine series={series} label={label} />;
};

/** Text/checkbox fields as one state object: `<input {...f.bind("n")} />`, `<input type="checkbox" {...f.check("x")} />`. */
export function useFields<T extends Record<string, string | boolean>>(init: T) {
  const [v, set] = useState(init);
  return {
    v, set,
    bind: (k: keyof T & string) => ({ value: v[k] as string, onChange: (e: { target: { value: string } }) => set((p) => ({ ...p, [k]: e.target.value })) }),
    check: (k: keyof T & string) => ({ checked: v[k] as boolean, onChange: (e: { target: { checked: boolean } }) => set((p) => ({ ...p, [k]: e.target.checked })) }),
    num: (k: keyof T & string) => +(v[k] as string),
  };
}

/** A validated server call as a mutation; refreshes the listed query keys on success. */
export function useAct<S extends type.Any>(schema: S, method: string, path: string | ((b: never) => string), refresh: string[][] = []) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body?: unknown) => api(schema, method, typeof path === "function" ? path(body as never) : path, body) as Promise<S["infer"]>,
    onSuccess: () => refresh.forEach((queryKey) => qc.invalidateQueries({ queryKey })),
  });
}

export const Err = ({ m }: { m: { error: Error | null; isPending?: boolean } }) => (m.error ? <span className="text-sm text-destructive">{m.error.message}</span> : m.isPending ? <Loader2 className="size-4 animate-spin text-muted-foreground" /> : null);
export const Json = ({ data }: { data: unknown }) => (data === undefined ? null : <pre>{JSON.stringify(data, null, 1)}</pre>);
export const Sec = ({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) => (
  <Card className="my-4">
    <CardHeader><CardTitle className="text-primary">{title}</CardTitle>{note && <CardDescription>{note}</CardDescription>}</CardHeader>
    <CardContent>{children}</CardContent>
  </Card>
);
export const Lbl = ({ t, children }: { t: string; children: ReactNode }) => <label className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">{t} {children}</label>;
export const pct = (v: number | null | undefined, d = 1) => (v == null ? "-" : (v * 100).toFixed(d) + "%");
export const mb = (n: number) => (n > 1e6 ? (n / 1e6).toFixed(1) + " MB" : (n / 1e3).toFixed(0) + " KB");

const features = tableFeatures({});
const helper = createColumnHelper<typeof features, Record<string, unknown>>();

/** Read-only table: columns are `[key, header]` pairs over plain rows. */
export function DataTable({ rows, cols }: { rows: Record<string, unknown>[]; cols: [string, string][] }) {
  const columns = useMemo(() => helper.columns(cols.map(([k, h]) => helper.accessor(k, { header: h, cell: (c) => { const v = c.getValue(); return v == null ? "-" : typeof v === "number" ? +v.toFixed(3) : String(v); } }))), [cols]);
  const table = useTable({ features, columns, data: rows });
  return (
    <Table>
      <TableHeader>{table.getHeaderGroups().map((g) => <TableRow key={g.id}>{g.headers.map((h) => <TableHead key={h.id}>{h.isPlaceholder ? null : <table.FlexRender header={h} />}</TableHead>)}</TableRow>)}</TableHeader>
      <TableBody>{table.getRowModel().rows.map((r) => <TableRow key={r.id}>{r.getAllCells().map((c) => <TableCell key={c.id}><table.FlexRender cell={c} /></TableCell>)}</TableRow>)}</TableBody>
    </Table>
  );
}

