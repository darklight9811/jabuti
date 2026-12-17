import { useLiveQuery } from "@tanstack/react-db";
import { PageHeader } from "@/components/page-header";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { MixtureSettings } from "@/components/mixture-config";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { mixtures, stateQuery } from "../lib/db";

export const Route = createFileRoute("/mixtures/")({ component: Mixtures });

/** All mixtures: what each blends, language targets, create / settings / delete. */
function Mixtures() {
  const { data: mixes } = useLiveQuery({ query: (q) => q.from({ m: mixtures }) });
  const { data: state } = useQuery(stateQuery());
  const [creating, setCreating] = useState(false), [id, setId] = useState(""), [picked, setPicked] = useState<string[]>([]);
  const srcs = state?.workspace.sources ?? [], toks = state?.tokenizers ?? [];
  const name = id.trim(), taken = mixes.some((m) => m.id === name);
  const close = () => { setCreating(false); setId(""); setPicked([]); };
  const create = () => {
    mixtures.insert({ id: name, entries: picked.map((source) => ({ source, weight: 1, tokenizer: toks.find((t) => t.modality === srcs.find((s) => s.id === source)?.modality)?.id ?? "text/bytes" })) } as never);
    close();
  };
  return (
    <div className="space-y-6">
      <PageHeader crumbs={[{ label: "Mixtures" }]} title="Mixtures" description={"How much of each dataset the model sees during training."}>
        <Button onClick={() => setCreating(true)}><Plus /> New mixture</Button>
      </PageHeader>
      {mixes.length === 0 && <div className="rounded-lg border border-dashed py-10 text-center text-muted-foreground">No mixtures yet.<div className="mt-3"><Button onClick={() => setCreating(true)}>Create the first one</Button></div></div>}
      {mixes.length > 0 && (
        <Table>
          <TableHeader><TableRow><TableHead>Mixture</TableHead><TableHead className="w-full">Sources</TableHead><TableHead>Language targets</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>{mixes.map((m) => {
            const total = m.entries.reduce((n, e) => n + e.weight, 0) || 1;
            return (
              <TableRow key={m.id}>
                <TableCell className="font-mono font-medium whitespace-nowrap">{m.id}</TableCell>
                <TableCell><div className="flex flex-wrap gap-1">{m.entries.length === 0 ? <span className="text-muted-foreground">none</span> : m.entries.map((e) => <Badge key={e.source} variant="secondary">{e.source} {Math.round((e.weight / total) * 100)}%</Badge>)}</div></TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">{m.targets ? Object.entries(m.targets).map(([k, v]) => `${k} ${Math.round(v * 100)}%`).join(" · ") : "–"}</TableCell>
                <TableCell className="w-px"><div className="flex items-center justify-end gap-1">
                  <MixtureSettings m={m} />
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-destructive hover:bg-destructive/15" onClick={() => confirm(`Delete mixture ${m.id}?`) && mixtures.delete(m.id)}><Trash2 /> Delete</Button>
                </div></TableCell>
              </TableRow>
            );
          })}</TableBody>
        </Table>
      )}
      <Dialog open={creating} onOpenChange={(o) => !o && close()}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>New mixture</DialogTitle><DialogDescription>Pick a name and the datasets to blend. Weights start equal; adjust them in Settings.</DialogDescription></DialogHeader>
          <div className="grid gap-1.5"><Label>Name</Label><Input placeholder="default" value={id} onChange={(e) => setId(e.target.value)} />{taken && <p className="text-xs text-destructive">A mixture with this name exists.</p>}</div>
          <div className="grid gap-2">
            <Label>Datasets</Label>
            {srcs.length === 0 && <p className="text-sm text-muted-foreground">No datasets yet. Import one first.</p>}
            {srcs.map((s) => (
              <label key={s.id} className="flex items-center gap-3 rounded-md border px-3 py-2 text-sm">
                <Input type="checkbox" checked={picked.includes(s.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, s.id] : p.filter((x) => x !== s.id)))} />
                <span className="font-mono">{s.id}</span><span className="text-muted-foreground">{s.modality} {s.kind}</span>
              </label>
            ))}
          </div>
          <DialogFooter><Button variant="ghost" onClick={close}>Cancel</Button><Button disabled={!name || taken} onClick={create}>Create</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
