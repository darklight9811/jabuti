import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { useState } from "react";
import { api } from "../lib/api";
import { Err, Lbl, MultiLine, Sec, palette, useAct, useFields } from "../lib/ui";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/gossip")({ component: Gossip });

const Swarm = type({
  "round?": "number", "groups?": "string[]",
  "history?": type({ global: "number", spread: "number", groups: "Record<string, number>" }).array(),
  peers: type({ id: "string", group: "string", alive: "boolean", "loss?": "number | null" }).array(),
  "edges?": type(["string", "string"]).array(),
  "published?": type({ ref: "string", step: "number", publisher: "string" }).array(),
});

function Gossip() {
  const f = useFields({ peers: "6", groups: "abc,xyz", local: "1", topo: "random", drop: "0", pub: "10" });
  const live = useQuery({ queryKey: ["gossip"], queryFn: () => api(Swarm, "GET", "gossip") });
  const [busy, setBusy] = useState(false);
  const R = [["gossip"], ["chunks"]];
  const start = useAct(Swarm, "POST", "gossip/start", R), run = useAct(Swarm, "POST", "gossip/run", R), peer = useAct(Swarm, "POST", "gossip/peer", R);
  const S = live.data, H = S?.history ?? [], groups = S?.groups ?? [];
  const series = [{ name: "global", color: palette[5]!, values: H.map((h) => h.global) }, ...groups.map((g, i) => ({ name: g, color: palette[i % 5]!, values: H.map((h) => h.groups[g] ?? null) })), { name: "spread", color: "#888", values: H.map((h) => h.spread) }];
  const pos = Object.fromEntries((S?.peers ?? []).map((p, i, a) => { const t = (2 * Math.PI * i) / Math.max(1, a.length); return [p.id, [150 + 110 * Math.cos(t), 150 + 110 * Math.sin(t)] as const]; }));
  const go = (n: number) => { setBusy(true); run.mutate({ rounds: n }, { onSettled: () => setBusy(false) }); };
  return (
    <Sec title="Gossip swarm (no coordinator)" note="Peers train on their own group's data and repeatedly average weights with a random neighbour: no server, any peer can join or leave. Lines: loss of the swarm's mean model on each group and overall; grey is how far peers still disagree. Click a peer to make it leave. A rotating peer signs checkpoints and publishes them to the chunk store.">
      <div className="my-1.5 flex flex-wrap items-center gap-2">
        <Lbl t="peers"><Input className="w-auto" size={3} {...f.bind("peers")} /></Lbl><Lbl t="groups"><Input className="w-auto" size={10} {...f.bind("groups")} /></Lbl><Lbl t="local steps"><Input className="w-auto" size={2} {...f.bind("local")} /></Lbl>
        <Lbl t="topology"><NativeSelect {...f.bind("topo")}><option>random</option><option>ring</option></NativeSelect></Lbl><Lbl t="drop"><Input className="w-auto" size={3} {...f.bind("drop")} /></Lbl><Lbl t="publish every"><Input className="w-auto" size={3} {...f.bind("pub")} /></Lbl>
        <Button variant="outline" size="sm" onClick={() => start.mutate({ peers: f.num("peers"), groups: f.v.groups.split(",").map((s) => s.trim()).filter(Boolean), local: f.num("local"), topology: f.v.topo, drop: f.num("drop"), publishEvery: f.num("pub") })}>start swarm</Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => go(1)}>+1 round</Button><Button variant="outline" size="sm" disabled={busy} onClick={() => go(10)}>+10 rounds</Button>
        <Button variant="outline" size="sm" onClick={() => peer.mutate({ action: "add", group: f.v.groups.split(",")[0]!.trim() })}>add peer</Button><Err m={start} /><Err m={run} /><Err m={peer} />
      </div>
      {S?.round != null && <div className="text-sm text-muted-foreground">round {S.round} · {S.peers.filter((p) => p.alive).length} alive{H.length ? ` · global ${H.at(-1)!.global.toFixed(3)} · spread ${H.at(-1)!.spread.toFixed(3)}` : ""}</div>}
      <div className="my-1.5 flex flex-wrap items-center gap-2">
        <svg width={300} height={300} style={{ background: "#14161c", borderRadius: 6 }}>
          {S?.edges?.filter(([a, b]) => pos[a] && pos[b]).map(([a, b], i) => <line key={i} x1={pos[a]![0]} y1={pos[a]![1]} x2={pos[b]![0]} y2={pos[b]![1]} stroke="#4a5266" />)}
          {S?.peers.map((p) => (
            <circle key={p.id} cx={pos[p.id]![0]} cy={pos[p.id]![1]} r={12} fill={p.alive ? palette[groups.indexOf(p.group) % 5] : "#333"} style={{ cursor: "pointer" }} onClick={() => peer.mutate({ action: "remove", id: p.id })}><title>{p.id} · {p.group} · loss {p.loss?.toFixed(3) ?? "-"}</title></circle>
          ))}
        </svg>
        <div style={{ flex: 1, minWidth: 320 }}><MultiLine series={series} label="loss" xLabel="round" /></div>
      </div>
      {!!S?.published?.length && <div className="text-sm text-muted-foreground">checkpoints: {S.published.map((p) => `r${p.step} by ${p.publisher} ${p.ref.slice(0, 10)}…`).join(" · ")} (fetchable from the Models page)</div>}
    </Sec>
  );
}
