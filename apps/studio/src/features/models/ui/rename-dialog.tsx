import { Shrink, Merge } from "lucide-react";
import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Err } from "@/shared/components/bits";
import { useFields } from "@/shared/lib/form";
import { mb } from "@/shared/lib/format";
import { Field } from "@/shared/components/field";
import { Model } from "@/features/models/domain/schemas";
import { useQuantize, useMergeAdapter } from "@/features/models/io/hooks";
import { quantize } from "@/features/models/io/query";

/** Shrink a model to int8, or merge an adapter into a new base model: both write a new base. */
export function Namer({ target, onClose }: { target: { kind: "quantize" | "merge"; m: Model } | null; onClose: () => void }) {
  const f = useFields({ name: "" }),
    quant = useQuantize(),
    merge = useMergeAdapter();
  const [seen, setSeen] = useState<unknown>(null);
  if (target !== seen) {
    setSeen(target);
    f.set({ name: target ? `${target.m.name}${target.kind === "quantize" ? "-q8" : "-merged"}` : "" });
    quant.reset();
    merge.reset();
  }
  const name = f.v.name.trim(),
    q = target?.kind === "quantize",
    m = q ? quant : merge;
  return (
    <Dialog open={target !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{q ? "Shrink to int8" : "Merge into a base model"}</DialogTitle>
          <DialogDescription>
            {q
              ? `Stores ${target?.m.name} with 8-bit weights: about 4× smaller, with a little rounding error. It is saved as a new base model; the original stays.`
              : `Bakes ${target?.m.name} into its base model and saves the result as a new base model. The adapter stays. A configured safety gate may block this.`}
          </DialogDescription>
        </DialogHeader>
        <Field label="Name of the new base model">
          <Input {...f.bind("name")} />
        </Field>
        {quant.data && q && (
          <p className="text-sm text-primary">
            {mb(quant.data.from)} → {mb(quant.data.to)} ({(quant.data.from / quant.data.to).toFixed(1)}× smaller). It is now listed as a base model.
          </p>
        )}
        {merge.isSuccess && !q && <p className="text-sm text-primary">Done. It is now listed as a base model.</p>}
        <DialogFooter className="items-center">
          <Err m={m} />
          <Button variant="ghost" onClick={onClose}>
            {m.isSuccess ? "Close" : "Cancel"}
          </Button>
          <Button
            disabled={!/^[\w.-]+$/.test(name) || m.isPending || m.isSuccess}
            onClick={() => (q ? quant.mutate({ model: `${target!.m.kind === "run" ? "run" : "base"}:${target!.m.name}`, name }) : merge.mutate({ adapter: target!.m.name, name }))}
          >
            {q ? "Shrink" : "Merge"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
