import { type } from "arktype";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { Err } from "@/shared/components/bits";
import { useFields } from "@/shared/lib/form";
import { Field } from "@/shared/components/field";
import { useRunEvaluation, useEvalModels } from "@/features/evals/io/hooks";
import { Model } from "@/features/models/domain/schemas";

/** Score one model on all tasks. */
export function RunDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { models } = useEvalModels();
  const f = useFields({ ckpt: "latest", heldout: false, limit: "200" });
  const run = useRunEvaluation();
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          run.reset();
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Run evaluation</DialogTitle>
          <DialogDescription>Scores a model on every task and adds it to the table.</DialogDescription>
        </DialogHeader>
        <Field label="Model">
          <NativeSelect className="h-9" {...f.bind("ckpt")}>
            {models.map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Items per task" hint="Fewer is faster; code tasks use at most 50.">
          <Input type="number" min={1} {...f.bind("limit")} />
        </Field>
        <label className="flex items-start gap-3 rounded-md border p-3 text-sm">
          <Input type="checkbox" className="mt-0.5" {...f.check("heldout")} />
          <span>
            <span className="font-medium">Held-out split</span>
            <span className="block text-muted-foreground">Use only items that were kept out of training.</span>
          </span>
        </label>
        {run.data && <p className="text-sm text-primary">Evaluated on {run.data.tasks || "no"} task(s).</p>}
        <DialogFooter className="items-center">
          <Err m={run} />
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button disabled={run.isPending} onClick={() => run.mutate({ ckpt: f.v.ckpt, heldout: f.v.heldout, limit: f.num("limit") })}>
            Run
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
