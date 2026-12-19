import { type } from "arktype";
import { Button } from "@/shared/ui/button";
import { NativeSelect } from "@/shared/ui/native-select";
import { Input } from "@/shared/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { Err, Sec, Lbl } from "@/shared/components/bits";
import { DataTable } from "@/shared/components/data-table";
import { MultiLine, palette } from "@/shared/components/charts";
import { useFields } from "@/shared/lib/form";
import { pct } from "@/shared/lib/format";
import { SimRun, Presets, PATH_COLOR } from "@/features/network/domain/schemas";
import { useNatPresets, useNatMatrix, useSimulate, useSimulateScaling, useSimulateNat } from "@/features/network/io/hooks";
import { simulate } from "@/features/network/io/query";

export function Network() {
  const f = useFields({
    n: "8",
    steps: "12",
    strat: "sync",
    lat: "10",
    jit: "5",
    drop: "0",
    to: "300",
    clip: "0",
    noise: "0",
    secure: false,
    tree: "0",
    ls: "1",
    codec: "f32",
    preset: "",
    peers: "1000",
    badRelays: "0",
  });
  const sim = useSimulate(),
    scale = useSimulateScaling();
  const presets = useNatPresets();
  const matrix = useNatMatrix();
  const nat = useSimulateNat();
  const common = () => ({
    peers: f.num("n"),
    steps: f.num("steps"),
    strategy: f.v.strat,
    latency: f.num("lat"),
    jitter: f.num("jit"),
    drop: f.num("drop"),
    timeout: f.num("to"),
    clip: f.num("clip"),
    noise: f.num("noise"),
    secure: f.v.secure,
    tree: f.num("tree"),
    localSteps: f.num("ls"),
    codec: f.v.codec,
  });
  const R = sim.data?.report,
    C = sim.data?.control;
  const series = R
    ? [{ name: "this run", color: palette[0]!, values: R.history.map((h) => h.loss) }, ...(C ? [{ name: "ideal control", color: palette[1]!, values: C.history.map((h) => h.loss) }] : [])]
    : [];
  const row = (name: string, x: SimRun) => ({
    run: name,
    steps: x.steps,
    wall: `${(x.wallMs / 1000).toFixed(1)} s`,
    loss: x.finalLoss == null ? "NaN" : x.finalLoss.toFixed(3),
    traffic: `${(x.bytesPerStep / 1e3).toFixed(0)} KB/step`,
  });
  return (
    <>
      <Sec
        title="Network simulator"
        note="Real training with a real coordinator, over simulated links. Compute shares this machine's CPU, so read it as protocol behaviour (loss, bytes, stalls), not parallel speedup. Faults also run an ideal control for comparison."
      >
        <div className="my-1.5 flex flex-wrap items-center gap-2">
          <Lbl t="peers">
            <Input className="w-auto" size={3} {...f.bind("n")} />
          </Lbl>
          <Lbl t="steps">
            <Input className="w-auto" size={3} {...f.bind("steps")} />
          </Lbl>
          <Lbl t="strategy">
            <NativeSelect {...f.bind("strat")}>
              <option>sync</option>
              <option>async</option>
            </NativeSelect>
          </Lbl>
          <Lbl t="latency ms">
            <Input className="w-auto" size={3} {...f.bind("lat")} />
          </Lbl>
          <Lbl t="jitter">
            <Input className="w-auto" size={3} {...f.bind("jit")} />
          </Lbl>
          <Lbl t="drop 0-1">
            <Input className="w-auto" size={4} {...f.bind("drop")} />
          </Lbl>
          <Lbl t="timeout ms">
            <Input className="w-auto" size={4} {...f.bind("to")} />
          </Lbl>
        </div>
        <div className="my-1.5 flex flex-wrap items-center gap-2">
          <Lbl t="clip">
            <Input className="w-auto" size={3} {...f.bind("clip")} />
          </Lbl>
          <Lbl t="noise z">
            <Input className="w-auto" size={3} {...f.bind("noise")} />
          </Lbl>
          <label>
            <Input type="checkbox" {...f.check("secure")} /> secure sum
          </label>
          <Lbl t="aggregators">
            <Input className="w-auto" size={2} {...f.bind("tree")} />
          </Lbl>
          <Lbl t="local steps">
            <Input className="w-auto" size={2} {...f.bind("ls")} />
          </Lbl>
          <Lbl t="codec">
            <NativeSelect {...f.bind("codec")}>
              {["f32", "int8", "topk8:0.1", "topk8:0.02"].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </NativeSelect>
          </Lbl>
        </div>
        <div className="my-1.5 flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" disabled={sim.isPending} onClick={() => sim.mutate(common())}>
            run
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={scale.isPending}
            onClick={() => scale.mutate({ counts: [1, 2, 4, 8, 16], steps: f.num("steps"), strategy: f.v.strat, latency: f.num("lat"), localSteps: f.num("ls"), codec: f.v.codec })}
          >
            scaling curve
          </Button>
          <Err m={sim} />
          <Err m={scale} />
        </div>
        {R && (
          <>
            <MultiLine series={series} label="loss" />
            <DataTable
              rows={[row("this run", R), ...(C ? [row("ideal control", C)] : [])]}
              cols={[
                ["run", "run"],
                ["steps", "steps"],
                ["wall", "wall"],
                ["loss", "final loss"],
                ["traffic", "traffic"],
              ]}
            />
            <div className="text-sm text-muted-foreground">{R.aggregators ? `${R.aggregators} aggregator nodes` : ""}</div>
          </>
        )}
        {scale.data && (
          <DataTable
            rows={scale.data.map((r) => ({ ...r, stepsPerSec: r.stepsPerSec.toFixed(2), finalLoss: r.finalLoss.toFixed(3), kb: (r.bytesPerStep / 1e3).toFixed(0) }))}
            cols={[
              ["peers", "peers"],
              ["stepsPerSec", "steps/s"],
              ["finalLoss", "final loss"],
              ["kb", "KB/step"],
            ]}
          />
        )}
      </Sec>
      <Sec title="Connectivity" note="Which path two nodes end up on (direct / port-mapped / hole-punched / relay). Presets are editable in packages/server/src/simulator/nat.ts.">
        <div className="my-1.5 flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => matrix.refetch()}>
            show NAT pair matrix
          </Button>
        </div>
        {matrix.data && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead />
                {matrix.data.nats.map((n) => (
                  <TableHead key={n}>{n}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {matrix.data.nats.map((a, i) => (
                <TableRow key={a}>
                  <TableHead>{a}</TableHead>
                  {matrix.data.matrix[i]!.map((o, j) => (
                    <TableCell key={j} style={{ color: PATH_COLOR[o.path] }}>
                      {o.path}
                      {o.transport === "tcp-wss" && " (wss)"}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <div className="my-1.5 flex flex-wrap items-center gap-2">
          <Lbl t="population">
            <NativeSelect {...f.bind("preset")}>
              <option value="">home broadband</option>
              {Object.keys(presets.data ?? {}).map((p) => (
                <option key={p}>{p}</option>
              ))}
            </NativeSelect>
          </Lbl>
          <Lbl t="peers">
            <Input className="w-auto" size={5} {...f.bind("peers")} />
          </Lbl>
          <Lbl t="bad relays">
            <Input className="w-auto" size={3} {...f.bind("badRelays")} />
          </Lbl>
          <Button variant="outline" size="sm" onClick={() => nat.mutate({ preset: f.v.preset || "home broadband", peers: f.num("peers"), badRelays: f.num("badRelays") })}>
            simulate
          </Button>
          <Err m={nat} />
          {nat.data && (
            <a download="network-sim.json" href={"data:application/json," + encodeURIComponent(JSON.stringify(nat.data))}>
              export
            </a>
          )}
        </div>
        {nat.data && (
          <>
            <div className="text-sm text-muted-foreground">
              {nat.data.connected} connected, {nat.data.failed} failed ({pct(nat.data.successRate)}) · direct {pct(nat.data.shares.direct)}, relayed {pct(nat.data.shares.relayed)} of connections,{" "}
              {pct(nat.data.relayedTrafficShare)} of traffic · connect p50 {nat.data.timeToConnectMs.p50.toFixed(0)} ms, p95 {nat.data.timeToConnectMs.p95.toFixed(0)} ms
            </div>
            <DataTable
              rows={Object.entries(nat.data.matrix)
                .sort((a, b) => b[1].n - a[1].n)
                .map(([k, m]) => ({ pair: k.replace("|", " ↔ "), n: m.n, ok: pct(m.ok / m.n) }))}
              cols={[
                ["pair", "NAT pair"],
                ["n", "attempts"],
                ["ok", "success"],
              ]}
            />
          </>
        )}
      </Sec>
    </>
  );
}
