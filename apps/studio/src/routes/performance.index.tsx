import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/page-header";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { Download, Eye, Gauge, Trash2 } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "../lib/api";
import { gpuBench } from "../lib/gpu";
import { Perf } from "../lib/schemas";
import { getServerUrl } from "../lib/server-url";
import { Err, useAct } from "../lib/ui";

export const Route = createFileRoute("/performance/")({ component: Performance });

const Micro = type({ backends: type({ id: "string", matmul: type({ n: "number", gflops: "number" }).array() }).array(), ops: "Record<string, number>" });
const Ok = type({ ok: "boolean" });
const PC: Record<string, string> = { forward: "#4aa3df", backward: "#2f6f9f", "data.batch": "#e6b35a", "net.rtt": "#a99be0", "net.wait": "#555e6b" };
type Run = (typeof Perf.infer)["runs"][number];
const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;

/** Performance of training runs: where the time goes live, every recorded run compared with the one before, and kernel benchmarks. */
function Performance() {
  const { data } = useQuery({ queryKey: ["perf"], queryFn: () => api(Perf, "GET", "perf"), refetchInterval: 2000 });
  const [viewing, setViewing] = useState<Run | null>(null), [bench, setBench] = useState(false);
  const del = useAct(Ok, "DELETE", (b: { at: number }) => `perf/run?at=${b.at}`, [["perf"]]);
  const live = data?.live, rs = (data?.runs ?? []).slice().reverse();
  return (
    <div className="space-y-6">
      <PageHeader crumbs={[{ label: "Performance" }]} title="Performance" description={"Throughput of each training run, and what it was bound by."}>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" asChild><a href={`${getServerUrl()}/api/perf/trace`} download="jabuti-trace.json"><Download /> Trace</a></Button>
          <Button onClick={() => setBench(true)}><Gauge /> Benchmarks</Button>
        </div>
      </PageHeader>
      {live && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-primary">Live run<Badge variant="secondary">{live.report.verdict}</Badge></CardTitle>
            <CardDescription>
              {live.tokensPerSec.toFixed(0)} tokens/s · {live.stepMs.toFixed(0)} ms/step · step {live.step}{live.bytes && ` · ${mb(live.bytes.in)} in / ${mb(live.bytes.out)} out`}{live.memory && ` · rss ${(live.memory.rss / 1e6).toFixed(0)} MB`}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <Legend />
            {live.workers?.map((w) => <Bar key={String(w.id)} label={`${String(w.id)} · sent ${((Number(w["bytes.out"]) || 0) / 1e3).toFixed(0)} KB`} values={w} />)}
            {live.coordinator && <p className="text-sm text-muted-foreground">Coordinator: {Object.entries(live.coordinator).map(([k, x]) => `${k} ${x.sum.toFixed(0)} ms (${x.n}×)`).join(" · ")}</p>}
          </CardContent>
        </Card>
      )}
      {rs.length === 0 && <div className="rounded-lg border border-dashed py-10 text-center text-muted-foreground">No recorded runs yet. They appear here when a training run finishes.</div>}
      {rs.length > 0 && (
        <Table>
          <TableHeader><TableRow><TableHead className="w-full">Run</TableHead><TableHead className="hidden xl:table-cell">Strategy</TableHead><TableHead className="text-right">Workers</TableHead><TableHead className="hidden text-right xl:table-cell">Steps</TableHead><TableHead className="text-right">Tokens/s</TableHead><TableHead className="text-right">ms/step</TableHead><TableHead className="text-right">vs previous</TableHead><TableHead>Bound by</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>{rs.map((r, i) => {
            const p = rs[i + 1], d = p && p.tokensPerSec ? (r.tokensPerSec / p.tokensPerSec - 1) * 100 : null;
            return (
              <TableRow key={r.at}>
                <TableCell className="font-mono font-medium whitespace-nowrap">{r.label}<span className="ml-2 font-sans text-xs font-normal text-muted-foreground">{new Date(r.at).toLocaleString()}</span></TableCell>
                <TableCell className="hidden text-muted-foreground xl:table-cell">{r.strategy}</TableCell>
                <TableCell className="text-right tabular-nums">{r.workers}</TableCell>
                <TableCell className="hidden text-right tabular-nums xl:table-cell">{r.steps}</TableCell>
                <TableCell className="text-right tabular-nums">{r.tokensPerSec.toFixed(0)}</TableCell>
                <TableCell className="text-right tabular-nums">{r.stepMs.toFixed(0)}</TableCell>
                <TableCell className={`text-right tabular-nums ${d === null ? "text-muted-foreground" : d >= 0 ? "text-primary" : "text-destructive"}`}>{d === null ? "–" : `${d >= 0 ? "+" : ""}${d.toFixed(0)}%`}</TableCell>
                <TableCell className="whitespace-nowrap"><Badge variant="outline">{r.verdict}</Badge></TableCell>
                <TableCell className="w-px"><div className="flex items-center justify-end gap-1">
                  <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setViewing(r)}><Eye /> Details</Button>
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-destructive hover:bg-destructive/15" disabled={del.isPending} onClick={() => confirm(`Delete the record of ${r.label}?`) && del.mutate({ at: r.at })}><Trash2 /> Delete</Button>
                </div></TableCell>
              </TableRow>
            );
          })}</TableBody>
        </Table>
      )}
      <Err m={del} />
      <Dialog open={viewing !== null} onOpenChange={(o) => !o && setViewing(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle className="font-mono">{viewing?.label}</DialogTitle><DialogDescription>{viewing && new Date(viewing.at).toLocaleString()}</DialogDescription></DialogHeader>
          {viewing && <Details r={viewing} />}
        </DialogContent>
      </Dialog>
      <BenchDialog open={bench} onClose={() => setBench(false)} />
    </div>
  );
}

const Legend = () => <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">{Object.entries(PC).map(([k, c]) => <span key={k} className="flex items-center gap-1"><span className="size-2.5 rounded-sm" style={{ background: c }} />{k}</span>)}</div>;

/** One horizontal bar split by the phases a worker spent its time in. */
function Bar({ label, values }: { label: string; values: Record<string, string | number> }) {
  const tot = Object.keys(PC).reduce((a, k) => a + (Number(values[k]) || 0), 0) || 1;
  return (
    <div className="grid gap-1">
      <span className="text-sm text-muted-foreground">{label} · {Object.keys(PC).map((k) => `${k} ${(((Number(values[k]) || 0) / tot) * 100).toFixed(0)}%`).join(" · ")}</span>
      <div className="flex h-5 overflow-hidden rounded">{Object.keys(PC).map((k) => <div key={k} title={`${k} ${(Number(values[k]) || 0).toFixed(0)} ms`} style={{ width: `${((Number(values[k]) || 0) / tot) * 100}%`, background: PC[k] }} />)}</div>
    </div>
  );
}

function Details({ r }: { r: Run }) {
  const rows: [string, string][] = [["Strategy", r.strategy], ["Workers", String(r.workers)], ["Steps", String(r.steps)], ["Tokens per second", r.tokensPerSec.toFixed(0)], ["Time per step", `${r.stepMs.toFixed(0)} ms`], ["Verdict", r.verdict],
    ...(r.dropRate !== undefined ? [["Dropped updates", `${(r.dropRate * 100).toFixed(1)}%`] as [string, string]] : []), ...(r.bytes ? [["Network", `${mb(r.bytes.in)} in / ${mb(r.bytes.out)} out`] as [string, string]] : [])];
  return (
    <div className="grid gap-4">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">{rows.map(([k, x]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="text-right font-medium">{x}</dd></div>)}</dl>
      {r.share && (
        <div className="grid gap-1.5"><span className="text-sm text-muted-foreground">Share of time</span>
          {Object.entries(r.share).map(([k, x]) => <div key={k} className="flex items-center gap-2 text-sm"><span className="w-20 text-muted-foreground">{k}</span><div className="h-3 rounded-sm bg-primary" style={{ width: `${Math.max(1, x * 70)}%` }} /><span className="tabular-nums">{(x * 100).toFixed(0)}%</span></div>)}
        </div>
      )}
    </div>
  );
}

/** Kernel benchmark on the model server, and a WebGPU matmul in this browser. */
function BenchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const micro = useAct(Micro, "POST", "perf/micro");
  const [gpu, setGpu] = useState<string[]>([]), [gpuErr, setGpuErr] = useState("");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader><DialogTitle>Benchmarks</DialogTitle><DialogDescription>How fast the matrix kernels run: on the model server's CPU backends, and on this browser's GPU.</DialogDescription></DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={micro.isPending} onClick={() => micro.mutate({})}>Kernel benchmark (server)</Button>
          <Button variant="outline" onClick={() => { setGpuErr(""); setGpu(["running…"]); gpuBench().then(setGpu, (e) => { setGpu([]); setGpuErr(String(e)); }); }}>WebGPU matmul (this browser)</Button>
          <Err m={micro} />{gpuErr && <span className="text-sm text-destructive">{gpuErr}</span>}
        </div>
        {micro.data && (
          <div className="grid gap-3">
            <Table><TableHeader><TableRow><TableHead>Backend</TableHead>{micro.data.backends[0]?.matmul.map((m) => <TableHead key={m.n} className="text-right">{m.n}² GFLOPS</TableHead>)}</TableRow></TableHeader>
              <TableBody>{micro.data.backends.map((b) => <TableRow key={b.id}><TableCell className="font-mono">{b.id}</TableCell>{b.matmul.map((m) => <TableCell key={m.n} className="text-right tabular-nums">{m.gflops.toFixed(2)}</TableCell>)}</TableRow>)}</TableBody></Table>
            <p className="text-sm text-muted-foreground">Ops (ms, 256²): {Object.entries(micro.data.ops).map(([k, x]) => `${k} ${x.toFixed(2)}`).join(" · ")}</p>
          </div>
        )}
        {gpu.length > 0 && <pre>{gpu.join("\n")}</pre>}
      </DialogContent>
    </Dialog>
  );
}
