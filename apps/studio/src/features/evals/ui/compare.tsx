import { useState } from "react";
import { Label } from "@/shared/ui/label";
import { NativeSelect } from "@/shared/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { Empty } from "@/shared/components/bits";
import { Task, Row } from "@/features/evals/domain/schemas";
import { f3, lower } from "@/features/evals/helpers/score";
import { Model } from "@/features/models/domain/schemas";

/** Two scored models, task by task, from the stored scores. */
export function Compare({ cks, tasks, results }: { cks: string[]; tasks: Task[]; results: Row[] }) {
  const [a, setA] = useState(""),
    [b, setB] = useState("");
  const A = cks.includes(a) ? a : (cks[0] ?? ""),
    B = cks.includes(b) ? b : (cks[1] ?? cks[0] ?? "");
  if (cks.length < 2) return <Empty>Score at least two models to compare them.</Empty>;
  const get = (c: string, t: string) => results.find((r) => r.ckpt === c && r.task === t);
  const rows = tasks.map((t) => {
    const x = get(A, t.id),
      y = get(B, t.id),
      low = lower(x?.metric ?? y?.metric),
      d = x?.score != null && y?.score != null ? y.score - x.score : null;
    return { t, x, y, d, win: d == null || d === 0 ? "" : d > 0 !== low ? "b" : "a" };
  });
  const wins = (w: string) => rows.filter((r) => r.win === w).length;
  const pick = (v: string, set: (s: string) => void, l: string) => (
    <div className="grid gap-1.5">
      <Label>{l}</Label>
      <NativeSelect className="h-9" value={v} onChange={(x) => set(x.target.value)}>
        {cks.map((c) => (
          <option key={c}>{c}</option>
        ))}
      </NativeSelect>
    </div>
  );
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {pick(A, setA, "Model A")}
        {pick(B, setB, "Model B")}
      </div>
      <p className="text-sm text-muted-foreground">
        {A === B ? (
          "Pick two different models."
        ) : (
          <>
            <b className="text-foreground">{A}</b> is better on {wins("a")} task{wins("a") === 1 ? "" : "s"}, <b className="text-foreground">{B}</b> on {wins("b")},{" "}
            {rows.length - wins("a") - wins("b")} tied or not scored on both.
          </>
        )}
      </p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-full">Task</TableHead>
            <TableHead className="text-right">A</TableHead>
            <TableHead className="text-right">B</TableHead>
            <TableHead className="text-right">B − A</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ t, x, y, d, win }) => (
            <TableRow key={t.id}>
              <TableCell className="font-mono">{t.id}</TableCell>
              <TableCell className={`text-right tabular-nums ${win === "a" ? "font-semibold text-primary" : ""}`}>{f3(x?.score)}</TableCell>
              <TableCell className={`text-right tabular-nums ${win === "b" ? "font-semibold text-primary" : ""}`}>{f3(y?.score)}</TableCell>
              <TableCell className="text-right tabular-nums text-muted-foreground">{d == null ? "–" : (d > 0 ? "+" : "") + d.toFixed(3)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
