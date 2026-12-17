import { type } from "arktype";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { Err } from "@/shared/components/bits";
import { useFields } from "@/shared/lib/form";
import { Field } from "@/shared/components/field";
import { useStartSwarm } from "@/features/gossip/io/hooks";

/** The knobs of a new swarm. Starting one replaces the current swarm. */
export function NewSwarm({ open, onClose }: { open: boolean; onClose: () => void }) {
  const f = useFields({ peers: "6", groups: "abc,xyz", local: "1", topo: "random", drop: "0", pub: "10" });
  const start = useStartSwarm();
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
