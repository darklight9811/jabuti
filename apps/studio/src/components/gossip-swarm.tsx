import { useQuery } from "@tanstack/react-query";
import { type } from "arktype";
import { FastForward, Play, Plus, Trash2, UserPlus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "../lib/api";
import { Err, MultiLine, palette, useAct, useFields } from "../lib/ui";

const Swarm = type({
  "round?": "number", "groups?": "string[]",
  "history?": type({ global: "number", spread: "number", groups: "Record<string, number>" }).array(),
  peers: type({ id: "string", group: "string", alive: "boolean", "loss?": "number | null" }).array(),
  "edges?": type(["string", "string"]).array(),
  "published?": type({ ref: "string", step: "number", publisher: "string" }).array(),
});
const R = [["gossip"], ["chunks"]];
const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <div className="grid gap-1.5"><Label>{label}</Label>{children}{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>;

/** The Gossip tab of Training. A swarm of peers that train on their own data and average weights with random neighbours: no coordinator, peers can join and leave. A simulation on the model server. */
export function GossipSwarm() {
  const live = useQuery({ queryKey: ["gossip"], queryFn: () => api(Swarm, "GET", "gossip") });
  const [creating, setCreating] = useState(false), [busy, setBusy] = useState(false);
  const run = useAct(Swarm, "POST", "gossip/run", R), peer = useAct(Swarm, "POST", "gossip/peer", R);
  const S = live.data, H = S?.history ?? [], groups = S?.groups ?? [], started = S?.round != null;
  const alive = S?.peers.filter((p) => p.alive).length ?? 0, last = H.at(-1);
  const color = (g: string) => palette[Math.max(0, groups.indexOf(g)) % 5]!;
  const series = [{ name: "global", color: palette[5]!, values: H.map((h) => h.global) }, ...groups.map((g, i) => ({ name: g, color: palette[i % 5]!, values: H.map((h) => h.groups[g] ?? null) })), { name: "spread", color: "#8fb1c9", values: H.map((h) => h.spread) }];
  const pos = Object.fromEntries((S?.peers ?? []).map((p, i, a) => { const t = (2 * Math.PI * i) / Math.max(1, a.length); return [p.id, [150 + 110 * Math.cos(t), 150 + 110 * Math.sin(t)] as const]; }));
  const go = (n: number) => { setBusy(true); run.mutate({ rounds: n }, { onSettled: () => setBusy(false) }); };
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted-foreground">Decentralized training with no coordinator: each peer trains on its own group's data and keeps averaging weights with a random neighbour, until the whole swarm agrees on one model. A simulation on the model server.</p>
        <div className="flex flex-wrap items-center gap-2">
        {started && <Button variant="outline" disabled={peer.isPending} onClick={() => peer.mutate({ action: "add", group: groups[0] })}><UserPlus /> Add peer</Button>}
        {started && <Button variant="outline" disabled={busy} onClick={() => go(10)}><FastForward /> +10 rounds</Button>}
        {started && <Button disabled={busy} onClick={() => go(1)}><Play /> +1 round</Button>}
        <Button variant={started ? "outline" : "default"} onClick={() => setCreating(true)}><Plus /> {started ? "New swarm" : "Start a swarm"}</Button>
      </div>
      </div>
      {live.error && <p className="text-sm text-destructive">{live.error.message}</p>}
      <Err m={run} /><Err m={peer} />
      {!started && <div className="rounded-lg border border-dashed py-10 text-center text-muted-foreground">No swarm running. A swarm lives in the model server's memory and is forgotten when it restarts.<div className="mt-3"><Button onClick={() => setCreating(true)}>Start a swarm</Button></div></div>}
      {started && (
        <>
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {([["Round", String(S!.round)], ["Peers alive", `${alive} of ${S!.peers.length}`], ["Loss of the shared model", last ? last.global.toFixed(3) : "–"], ["Disagreement", last ? last.spread.toFixed(3) : "–"]] as [string, string][]).map(([t, v]) => (
              <Card key={t}><CardHeader className="pb-1"><CardDescription className="text-xs tracking-wide uppercase">{t}</CardDescription><CardTitle className="text-3xl font-bold tabular-nums">{v}</CardTitle></CardHeader></Card>
            ))}
          </section>
          <div className="grid gap-4 lg:grid-cols-[auto_1fr]">
            <Card>
              <CardHeader><CardTitle className="text-primary">Swarm</CardTitle><CardDescription>Lines are neighbour links, colors are data groups. Hover a peer for its loss.</CardDescription></CardHeader>
              <CardContent className="grid justify-items-center gap-3">
                <svg width={300} height={300} className="max-w-full rounded-md bg-background">
                  {S!.edges?.filter(([a, b]) => pos[a] && pos[b]).map(([a, b], i) => <line key={i} x1={pos[a]![0]} y1={pos[a]![1]} x2={pos[b]![0]} y2={pos[b]![1]} stroke="#3de8ff33" />)}
                  {S!.peers.map((p) => <circle key={p.id} cx={pos[p.id]![0]} cy={pos[p.id]![1]} r={12} fill={p.alive ? color(p.group) : "#2a3340"}><title>{p.id} · {p.group} · loss {p.loss?.toFixed(3) ?? "-"}</title></circle>)}
                </svg>
                <div className="flex flex-wrap justify-center gap-3 text-xs text-muted-foreground">{groups.map((g) => <span key={g} className="flex items-center gap-1"><span className="size-2.5 rounded-full" style={{ background: color(g) }} />{g}</span>)}</div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-primary">Loss per round</CardTitle><CardDescription>Loss of the swarm's average model on each group and overall. The grey line is how far peers still disagree: it should fall toward zero.</CardDescription></CardHeader>
              <CardContent>{H.length > 1 ? <MultiLine series={series} label="loss" xLabel="round" /> : <p className="text-sm text-muted-foreground">Run a few rounds to see the chart.</p>}</CardContent>
            </Card>
          </div>
          <section className="grid gap-2">
            <h2 className="text-sm font-semibold">Peers <span className="font-normal text-muted-foreground">({S!.peers.length})</span></h2>
            <Table>
              <TableHeader><TableRow><TableHead className="w-full">Peer</TableHead><TableHead>Group</TableHead><TableHead className="text-right">Loss</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>{S!.peers.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-mono">{p.id}</TableCell>
                  <TableCell><span className="flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{ background: color(p.group) }} />{p.group}</span></TableCell>
                  <TableCell className="text-right tabular-nums">{p.loss != null ? p.loss.toFixed(3) : "–"}</TableCell>
                  <TableCell><Badge variant="outline" className={p.alive ? "text-primary" : "text-muted-foreground"}>{p.alive ? "alive" : "left"}</Badge></TableCell>
                  <TableCell className="w-px"><Button size="sm" variant="ghost" className="h-7 px-2 text-destructive hover:bg-destructive/15" disabled={!p.alive || peer.isPending} onClick={() => peer.mutate({ action: "remove", id: p.id })}><Trash2 /> Remove</Button></TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
          </section>
          {!!S!.published?.length && (
            <section className="grid gap-2">
              <h2 className="text-sm font-semibold">Published checkpoints <span className="font-normal text-muted-foreground">({S!.published.length})</span></h2>
              <Table>
                <TableHeader><TableRow><TableHead>Round</TableHead><TableHead>Published by</TableHead><TableHead className="w-full">Reference</TableHead></TableRow></TableHeader>
                <TableBody>{S!.published.slice().reverse().map((p) => <TableRow key={p.ref}><TableCell className="tabular-nums">{p.step}</TableCell><TableCell className="font-mono">{p.publisher}</TableCell><TableCell className="font-mono text-muted-foreground">{p.ref.slice(0, 16)}…</TableCell></TableRow>)}</TableBody>
              </Table>
            </section>
          )}
        </>
      )}
      <NewSwarm open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}

/** The knobs of a new swarm. Starting one replaces the current swarm. */
function NewSwarm({ open, onClose }: { open: boolean; onClose: () => void }) {
  const f = useFields({ peers: "6", groups: "abc,xyz", local: "1", topo: "random", drop: "0", pub: "10" });
  const start = useAct(Swarm, "POST", "gossip/start", R);
  const names = f.v.groups.split(",").map((s) => s.trim()).filter(Boolean);
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { start.reset(); onClose(); } }}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader><DialogTitle>New swarm</DialogTitle><DialogDescription>Starting a swarm replaces the current one. The models are tiny, so rounds are fast.</DialogDescription></DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Peers (2 to 32)"><Input type="number" min={2} max={32} {...f.bind("peers")} /></Field>
          <Field label="Data groups" hint="Comma separated. Each peer learns one group's text."><Input {...f.bind("groups")} /></Field>
          <Field label="Local steps per round"><Input type="number" min={1} {...f.bind("local")} /></Field>
          <Field label="Topology" hint="Who can talk to whom."><NativeSelect className="h-9" {...f.bind("topo")}><option>random</option><option>ring</option></NativeSelect></Field>
          <Field label="Message loss (0 to 1)" hint="Chance that an exchange is dropped."><Input type="number" min={0} max={1} step={0.1} {...f.bind("drop")} /></Field>
          <Field label="Publish every (rounds)" hint="Saves a checkpoint of the shared model."><Input type="number" min={1} {...f.bind("pub")} /></Field>
        </div>
        <DialogFooter className="items-center"><Err m={start} /><Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={!names.length || start.isPending} onClick={() => start.mutate({ peers: f.num("peers"), groups: names, local: f.num("local"), topology: f.v.topo, drop: f.num("drop"), publishEvery: f.num("pub") }, { onSuccess: onClose })}>Start</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
