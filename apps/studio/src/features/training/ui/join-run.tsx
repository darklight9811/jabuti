import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Err } from "@/shared/components/bits";
import { Field } from "@/shared/components/field";
import { useFields } from "@/shared/lib/form";
import { useJoinRun } from "@/features/training/io/hooks";
import { splitJoinLink } from "@/features/training/helpers/join-link";

/** Lend this model server's machine to a run hosted by another one. */
export function JoinRun({ open, onClose }: { open: boolean; onClose: () => void }) {
  const f = useFields({ url: "", key: "", workers: "1" }),
    join = useJoinRun(),
    close = () => {
      join.reset();
      onClose();
    };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) close();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Join a run</DialogTitle>
          <DialogDescription>Your model server computes part of a run hosted somewhere else. It downloads the run's model and data from the host. Only join hosts you trust.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            join.mutate({ url: splitJoinLink(f.v.url).url, key: f.v.key, workers: f.num("workers") }, { onSuccess: close });
          }}
        >
          <Field label="Host address" hint="Or paste the link the host shared: it fills in the join key too.">
            <Input
              placeholder="http://192.168.0.10:3000"
              required
              autoFocus
              value={f.v.url}
              onChange={(e) => {
                const url = e.target.value;
                f.set((p) => ({ ...p, url, key: splitJoinLink(url).key ?? p.key }));
              }}
            />
          </Field>
          <Field label="Join key" hint="The host's owner finds it under Settings, Account.">
            <Input type="password" autoComplete="off" {...f.bind("key")} />
          </Field>
          <Field label="Workers">
            <Input type="number" min={1} max={16} {...f.bind("workers")} />
          </Field>
          <DialogFooter className="items-center">
            <Err m={join} />
            <Button type="button" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={!f.v.url.trim() || join.isPending}>
              Join
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
