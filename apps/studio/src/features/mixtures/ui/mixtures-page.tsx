import { confirmAsk } from "@/shared/components/dialogs";
import { RowActions } from "@/shared/components/row-actions";
import { PageHeader } from "@/features/shell/ui/page-header";
import { Layers, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { SelectCell, SelectHead, SelectionBar, useSelection } from "@/shared/components/selection";
import { HfMark } from "@/features/datasets/ui/hf-mark";
import { createMixture, deleteMixture } from "@/features/mixtures/app/mixtures";
import { MixtureSettings } from "@/features/mixtures/ui/mixture-config";
import { isRef } from "@/features/mixtures/helpers/nesting";
import { Mixture } from "@/features/workspace/domain/schemas";
import { mixtures } from "@/features/workspace/io/collections";
import { useServerState, useMixtures } from "@/features/workspace/io/hooks";

/** All mixtures: what each blends, language targets, create / settings / delete. */
export function MixturesPage() {
  const mixes = useMixtures(),
    sel = useSelection(mixes.map((m) => m.id));
  const { data: state } = useServerState();
  const [creating, setCreating] = useState(false),
    [id, setId] = useState(""),
    [picked, setPicked] = useState<string[]>([]),
    [inside, setInside] = useState<string[]>([]);
  const srcs = state?.workspace.sources ?? [],
    toks = state?.tokenizers ?? [];
  const name = id.trim(),
    taken = mixes.some((m) => m.id === name);
  const close = () => {
    setCreating(false);
    setId("");
    setPicked([]);
    setInside([]);
  };
  const create = () => {
    createMixture(name, picked, srcs, toks, inside);
    close();
  };
  return (
    <div className="space-y-6">
      <PageHeader crumbs={[{ label: "Mixtures" }]} title="Mixtures" description={"How much of each dataset the model sees during training."}>
        <Button onClick={() => setCreating(true)}>
          <Plus /> New mixture
        </Button>
      </PageHeader>
      {mixes.length === 0 && (
        <div className="py-10 text-center text-muted-foreground">
          No mixtures yet.
          <div className="mt-3">
            <Button onClick={() => setCreating(true)}>Create the first one</Button>
          </div>
        </div>
      )}
      {mixes.length > 0 && <SelectionBar sel={sel} what="mixtures" remove={(id) => deleteMixture(id).when("settled")} />}
      {mixes.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <SelectHead sel={sel} />
              <TableHead>Mixture</TableHead>
              <TableHead className="w-full">Sources</TableHead>
              <TableHead>Language targets</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {mixes.map((m) => {
              const total = m.entries.reduce((n, e) => n + e.weight, 0) || 1;
              return (
                <TableRow key={m.id}>
                  <SelectCell sel={sel} id={m.id} />
                  <TableCell className="font-mono font-medium whitespace-nowrap">{m.id}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {m.entries.length === 0 ? (
                        <span className="text-muted-foreground">none</span>
                      ) : (
                        m.entries.map((e) => (
                          <Badge key={isRef(e) ? `m:${e.mixture}` : e.source} variant={isRef(e) ? "outline" : "secondary"} title={isRef(e) ? "A mixture used whole" : undefined}>
                            {isRef(e) ? <Layers className="size-3" /> : null} {isRef(e) ? e.mixture : e.source} {Math.round((e.weight / total) * 100)}%
                          </Badge>
                        ))
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">
                    {m.targets
                      ? Object.entries(m.targets)
                          .map(([k, v]) => `${k} ${Math.round(v * 100)}%`)
                          .join(" · ")
                      : "–"}
                  </TableCell>
                  <TableCell className="w-px">
                    <RowActions>
                      <MixtureSettings m={m} />
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-destructive hover:bg-destructive/15"
                        onClick={async () => (await confirmAsk(`Delete mixture ${m.id}?`)) && deleteMixture(m.id)}
                      >
                        <Trash2 /> Delete
                      </Button>
                    </RowActions>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      <Dialog open={creating} onOpenChange={(o) => !o && close()}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>New mixture</DialogTitle>
            <DialogDescription>Pick a name and the datasets to blend. Weights start equal; adjust them in Settings.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label>Name</Label>
            <Input placeholder="default" value={id} onChange={(e) => setId(e.target.value)} />
            {taken && <p className="text-xs text-destructive">A mixture with this name exists.</p>}
          </div>
          <div className="grid gap-2">
            <Label>Datasets</Label>
            {srcs.length === 0 && <p className="text-sm text-muted-foreground">No datasets yet. Import one first.</p>}
            {srcs.map((s) => (
              <label key={s.id} className="flex items-center gap-3 rounded-md border px-3 py-2 text-sm">
                <Input type="checkbox" checked={picked.includes(s.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, s.id] : p.filter((x) => x !== s.id)))} />
                <span className="font-mono">{s.id}</span>
                <span className="text-muted-foreground">
                  {s.modality} {s.kind}
                </span>
                <HfMark kind={s.kind} origin={s.origin} />
              </label>
            ))}
          </div>
          {mixes.length > 0 && (
            <div className="grid gap-2">
              <Label>Mixtures inside it</Label>
              {mixes.map((m) => (
                <label key={m.id} className="flex items-center gap-3 rounded-md border px-3 py-2 text-sm">
                  <Input type="checkbox" checked={inside.includes(m.id)} onChange={(e) => setInside((p) => (e.target.checked ? [...p, m.id] : p.filter((x) => x !== m.id)))} />
                  <span className="font-mono">{m.id}</span>
                </label>
              ))}
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button disabled={!name || taken} onClick={create}>
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
