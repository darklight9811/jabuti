import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Err } from "@/shared/components/bits";
import { useFields } from "@/shared/lib/form";
import { Field } from "@/shared/components/field";
import { useImportAdapter } from "@/features/models/io/hooks";

export function ImportAdapter({ open, onClose }: { open: boolean; onClose: () => void }) {
  const f = useFields({ path: "" }),
    imp = useImportAdapter();
  const done = () => {
    imp.reset();
    f.set({ path: "" });
    onClose();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && done()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Import an adapter</DialogTitle>
          <DialogDescription>A LoRA adapter file (.adapter) on the model server's machine. It works on the base model it was trained on.</DialogDescription>
        </DialogHeader>
        <Field label="File path">
          <Input placeholder="C:/adapters/my.adapter" {...f.bind("path")} />
        </Field>
        <DialogFooter className="items-center">
          <Err m={imp} />
          <Button variant="ghost" onClick={done}>
            Cancel
          </Button>
          <Button disabled={!f.v.path.trim() || imp.isPending} onClick={() => imp.mutate({ path: f.v.path.trim() }, { onSuccess: done })}>
            Import
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
