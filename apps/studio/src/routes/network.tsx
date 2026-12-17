import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { api } from "../lib/api";
import { Any } from "../lib/schemas";
import { DataTable, Err, Json, Lbl, MultiLine, Sec, palette, pct, useAct, useFields } from "../lib/ui";

export const Route = createFileRoute("/network")({ component: Network });

const Hist = type({ step: "number", loss: "number | null" }).array();
const Run = type({
  steps: "number", wallMs: "number", finalLoss: "number | null", bytesPerStep: "number", "damaged?": "boolean", history: Hist,
  "trust?": { "[string]": { rejected: "number", "last?": "string" } }, "aggregators?": "number", "privacy?": "object | null",
});
const Sim = type({ report: Run, control: Run.or("null") });
const Scaling = type({ peers: "number", stepsPerSec: "number", finalLoss: "number", bytesPerStep: "number" }).array();
const Nat = type({
  peers: "number", connected: "number", failed: "number", successRate: "number", relayedTrafficShare: "number",
  shares: { direct: "number", relayed: "number" }, timeToConnectMs: { p50: "number", p95: "number" },
  matrix: { "[string]": { n: "number", ok: "number" } },
});
const Matrix = type({ nats: "string[]", matrix: type({ path: "string", transport: "string" }).array().array() });
const pathColor: Record<string, string> = { direct: "#8fd1a6", "port-mapped": "#8fd1a6", "hole-punched": "#d9c88a", relay: "#d98aa0" };

function Network() {
  const f = useFields({ n: "8", steps: "12", strat: "sync", lat: "10", jit: "5", drop: "0", to: "300", clip: "0", noise: "0", secure: false, agg: "mean", rep: "1", tree: "0", ls: "1", codec: "f32", bad: "0", beh: "flip", preset: "", peers: "1000", badRelays: "0", cn: "1000", cr: "2", cm: "600", cs: "20", cp: "0.5" });
  const sim = useAct(Sim, "POST", "sim"), scale = useAct(Scaling, "POST", "sim/scaling");
  const presets = useQuery({ queryKey: ["nat-presets"], queryFn: () => api(type("Record<string, unknown>"), "GET", "network/presets") });
  const matrix = useQuery({ queryKey: ["nat-matrix"], queryFn: () => api(Matrix, "GET", "network/matrix"), enabled: false });
  const nat = useAct(Nat, "POST", "network/simulate"), est = useAct(Any, "POST", "root/estimate"), load = useAct(Any, "POST", "root/loadtest");
  const common = () => ({ peers: f.num("n"), steps: f.num("steps"), strategy: f.v.strat, latency: f.num("lat"), jitter: f.num("jit"), drop: f.num("drop"), timeout: f.num("to"), clip: f.num("clip"), noise: f.num("noise"), secure: f.v.secure, aggregator: f.v.agg, replicas: f.num("rep"), tree: f.num("tree"), localSteps: f.num("ls"), codec: f.v.codec });
  const R = sim.data?.report, C = sim.data?.control;
  const series = R ? [{ name: "this run", color: palette[0]!, values: R.history.map((h) => h.loss) }, ...(C ? [{ name: "ideal control", color: palette[1]!, values: C.history.map((h) => h.loss) }] : [])] : [];
  const row = (name: string, x: typeof Run.infer) => ({ run: name, steps: x.steps, wall: `${(x.wallMs / 1000).toFixed(1)} s`, loss: x.finalLoss == null ? "NaN (destroyed)" : x.finalLoss.toFixed(3), traffic: `${(x.bytesPerStep / 1e3).toFixed(0)} KB/step` });
  const rejected = Object.entries(R?.trust ?? {}).filter(([, t]) => t.rejected).map(([w, t]) => `${w}: ${t.rejected} rejected (${t.last})`);
  return (
    <>
      <Sec title="Network simulator" note="Real training with a real coordinator, over simulated links. Compute shares this machine's CPU, so read it as protocol behaviour (loss, bytes, stalls), not parallel speedup. Faults also run an ideal control for comparison.">
        <div className="row">
          <Lbl t="peers"><input size={3} {...f.bind("n")} /></Lbl><Lbl t="steps"><input size={3} {...f.bind("steps")} /></Lbl>
          <Lbl t="strategy"><select {...f.bind("strat")}><option>sync</option><option>async</option></select></Lbl>
          <Lbl t="latency ms"><input size={3} {...f.bind("lat")} /></Lbl><Lbl t="jitter"><input size={3} {...f.bind("jit")} /></Lbl><Lbl t="drop 0-1"><input size={4} {...f.bind("drop")} /></Lbl><Lbl t="timeout ms"><input size={4} {...f.bind("to")} /></Lbl>
        </div>
        <div className="row">
          <Lbl t="clip"><input size={3} {...f.bind("clip")} /></Lbl><Lbl t="noise z"><input size={3} {...f.bind("noise")} /></Lbl><label><input type="checkbox" {...f.check("secure")} /> secure sum</label>
          <Lbl t="defence"><select {...f.bind("agg")}>{["mean", "median", "trimmed:0.2", "krum", "plain"].map((a) => <option key={a}>{a}</option>)}</select></Lbl>
          <Lbl t="replicas"><input size={2} {...f.bind("rep")} /></Lbl><Lbl t="aggregators"><input size={2} {...f.bind("tree")} /></Lbl><Lbl t="local steps"><input size={2} {...f.bind("ls")} /></Lbl>
          <Lbl t="codec"><select {...f.bind("codec")}>{["f32", "int8", "topk8:0.1", "topk8:0.02"].map((c) => <option key={c}>{c}</option>)}</select></Lbl>
        </div>
        <div className="row">
          <Lbl t="bad actors 0-1"><input size={4} {...f.bind("bad")} /></Lbl><Lbl t="behaviour"><select {...f.bind("beh")}>{["flip", "noise", "zero", "nan"].map((b) => <option key={b}>{b}</option>)}</select></Lbl>
          <button disabled={sim.isPending} onClick={() => sim.mutate({ ...common(), bad: f.num("bad"), behavior: f.v.beh })}>run</button>
          <button disabled={scale.isPending} onClick={() => scale.mutate({ counts: [1, 2, 4, 8, 16], steps: f.num("steps"), strategy: f.v.strat, latency: f.num("lat"), localSteps: f.num("ls"), codec: f.v.codec })}>scaling curve</button>
          <Err m={sim} /><Err m={scale} />
        </div>
        {R && (
          <>
            <MultiLine series={series} label="loss" />
            <DataTable rows={[row("this run", R), ...(C ? [row("ideal control", C)] : [])]} cols={[["run", "run"], ["steps", "steps"], ["wall", "wall"], ["loss", "final loss"], ["traffic", "traffic"]]} />
            <div className="muted">{[R.aggregators ? `${R.aggregators} aggregator nodes` : "", ...rejected].filter(Boolean).join(" · ")}</div>
          </>
        )}
        {scale.data && <DataTable rows={scale.data.map((r) => ({ ...r, stepsPerSec: r.stepsPerSec.toFixed(2), finalLoss: r.finalLoss.toFixed(3), kb: (r.bytesPerStep / 1e3).toFixed(0) }))} cols={[["peers", "peers"], ["stepsPerSec", "steps/s"], ["finalLoss", "final loss"], ["kb", "KB/step"]]} />}
      </Sec>
      <Sec title="Connectivity" note="Which path two nodes end up on (direct / port-mapped / hole-punched / relay). Presets are editable in packages/server/src/simulator/nat.ts.">
        <div className="row"><button onClick={() => matrix.refetch()}>show NAT pair matrix</button></div>
        {matrix.data && (
          <table><thead><tr><th />{matrix.data.nats.map((n) => <th key={n}>{n}</th>)}</tr></thead>
            <tbody>{matrix.data.nats.map((a, i) => <tr key={a}><th>{a}</th>{matrix.data.matrix[i]!.map((o, j) => <td key={j} style={{ color: pathColor[o.path] }}>{o.path}{o.transport === "tcp-wss" && " (wss)"}</td>)}</tr>)}</tbody></table>
        )}
        <div className="row">
          <Lbl t="population"><select {...f.bind("preset")}><option value="">home broadband</option>{Object.keys(presets.data ?? {}).map((p) => <option key={p}>{p}</option>)}</select></Lbl>
          <Lbl t="peers"><input size={5} {...f.bind("peers")} /></Lbl><Lbl t="bad relays"><input size={3} {...f.bind("badRelays")} /></Lbl>
          <button onClick={() => nat.mutate({ preset: f.v.preset || "home broadband", peers: f.num("peers"), badRelays: f.num("badRelays") })}>simulate</button><Err m={nat} />
          {nat.data && <a download="network-sim.json" href={"data:application/json," + encodeURIComponent(JSON.stringify(nat.data))}>export</a>}
        </div>
        {nat.data && (
          <>
            <div className="muted">{nat.data.connected} connected, {nat.data.failed} failed ({pct(nat.data.successRate)}) · direct {pct(nat.data.shares.direct)}, relayed {pct(nat.data.shares.relayed)} of connections, {pct(nat.data.relayedTrafficShare)} of traffic · connect p50 {nat.data.timeToConnectMs.p50.toFixed(0)} ms, p95 {nat.data.timeToConnectMs.p95.toFixed(0)} ms</div>
            <DataTable rows={Object.entries(nat.data.matrix).sort((a, b) => b[1].n - a[1].n).map(([k, m]) => ({ pair: k.replace("|", " ↔ "), n: m.n, ok: pct(m.ok / m.n) }))} cols={[["pair", "NAT pair"], ["n", "attempts"], ["ok", "success"]]} />
          </>
        )}
      </Sec>
      <Sec title="Root cost" note={<>For a cheap public root run <code>bun packages/server/src/cli.ts root --port 8080</code> (directory, auth, policy, signed manifests only; no training endpoints).</>}>
        <div className="row">
          <Lbl t="nodes"><input size={7} {...f.bind("cn")} /></Lbl><Lbl t="releases/day"><input size={2} {...f.bind("cr")} /></Lbl><Lbl t="manifest B"><input size={5} {...f.bind("cm")} /></Lbl><Lbl t="msgs/node/h"><input size={3} {...f.bind("cs")} /></Lbl><Lbl t="peer share"><input size={3} {...f.bind("cp")} /></Lbl>
          <button onClick={() => est.mutate({ nodes: f.num("cn"), releasesPerDay: f.num("cr"), manifestBytes: f.num("cm"), msgsPerNodeHour: f.num("cs"), msgBytes: 400, peerShare: f.num("cp") })}>estimate</button>
          <button disabled={load.isPending} onClick={() => load.mutate({ nodes: 200 })}>measure (200 nodes)</button><Err m={est} /><Err m={load} />
        </div>
        <Json data={est.data} /><Json data={load.data} />
      </Sec>
    </>
  );
}
