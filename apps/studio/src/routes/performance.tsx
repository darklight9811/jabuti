import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { useState } from "react";
import { api } from "../lib/api";
import { gpuBench } from "../lib/gpu";
import { DataTable, Err, Sec, useAct } from "../lib/ui";
import { Perf } from "../lib/schemas";

export const Route = createFileRoute("/performance")({ component: Performance });

const Micro = type({ backends: type({ id: "string", matmul: type({ n: "number", gflops: "number" }).array() }).array(), ops: "Record<string, number>" });
const PC: Record<string, string> = { forward: "#4aa3df", backward: "#2f6f9f", "data.batch": "#e6b35a", "net.rtt": "#a99be0", "net.wait": "#555e6b" };

function Performance() {
  const { data } = useQuery({ queryKey: ["perf"], queryFn: () => api(Perf, "GET", "perf"), refetchInterval: 2000 });
  const micro = useAct(Micro, "POST", "perf/micro");
  const [gpu, setGpu] = useState<string[]>([]), [gpuErr, setGpuErr] = useState("");
  const live = data?.live, runs = data?.runs ?? [];
  const rs = runs.slice().reverse();
  return (
    <>
      {live && (
        <Sec title="Live" note="Where the time goes. Workers report their own phases; wait = idle at the sync barrier, rtt = transfer.">
          <div>{live.report.verdict} · {live.tokensPerSec.toFixed(0)} tokens/s · {live.stepMs.toFixed(0)} ms/step{live.bytes && ` · ${(live.bytes.in / 1e6).toFixed(1)} MB in / ${(live.bytes.out / 1e6).toFixed(1)} MB out`}</div>
          {live.workers?.map((w) => {
            const tot = Object.keys(PC).reduce((a, k) => a + (Number(w[k]) || 0), 0) || 1;
            return (
              <div key={String(w.id)}>
                <span className="muted">{String(w.id)} · sent {((Number(w["bytes.out"]) || 0) / 1e3).toFixed(0)} KB · {Object.keys(PC).map((k) => `${k} ${(((Number(w[k]) || 0) / tot) * 100).toFixed(0)}%`).join(" · ")}</span>
                <div className="stack">{Object.keys(PC).map((k) => <div key={k} title={`${k} ${(Number(w[k]) || 0).toFixed(0)} ms`} style={{ width: `${((Number(w[k]) || 0) / tot) * 100}%`, background: PC[k] }} />)}</div>
              </div>
            );
          })}
          {live.coordinator && <div className="muted">coordinator: {Object.entries(live.coordinator).map(([k, v]) => `${k} ${v.sum.toFixed(0)} ms (${v.n}×)`).join(" · ")}{live.memory && ` · rss ${(live.memory.rss / 1e6).toFixed(0)} MB`}</div>}
        </Sec>
      )}
      <Sec title="Benchmarks">
        <div className="row">
          <button disabled={micro.isPending} onClick={() => micro.mutate({})}>kernel benchmark</button>
          <a href="/api/perf/trace" download>download trace (Perfetto / chrome://tracing)</a>
          <button onClick={() => { setGpuErr(""); setGpu(["running…"]); gpuBench().then(setGpu, (e) => { setGpu([]); setGpuErr(String(e)); }); }}>WebGPU matmul in this browser</button><Err m={micro} />{gpuErr && <span className="err">{gpuErr}</span>}
        </div>
        {micro.data && <div className="muted">{micro.data.backends.map((b) => `${b.id}: ${b.matmul.map((r) => `${r.n}² ${r.gflops.toFixed(2)}`).join(" / ")} GFLOPS`).join(" · ")} | ops (ms, 256²): {Object.entries(micro.data.ops).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(" ")}</div>}
        {gpu.length > 0 && <pre>{gpu.join("\n")}</pre>}
      </Sec>
      <Sec title="Runs">
        <DataTable rows={rs.map((r, i) => { const p = rs[i + 1]; return { ...r, vs: p ? `${((r.tokensPerSec / p.tokensPerSec - 1) * 100).toFixed(0)}%` : "" }; })} cols={[["label", "run"], ["strategy", "strategy"], ["workers", "workers"], ["steps", "steps"], ["tokensPerSec", "tokens/s"], ["stepMs", "ms/step"], ["verdict", "verdict"], ["vs", "vs previous"]]} />
      </Sec>
    </>
  );
}
