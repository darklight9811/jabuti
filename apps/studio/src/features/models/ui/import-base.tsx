import { type } from "arktype";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Err } from "@/shared/components/bits";
import { useFields } from "@/shared/lib/form";
import { Field } from "@/shared/components/field";
import { useImportBase } from "@/features/models/io/hooks";
import { Link } from "@tanstack/react-router";

/** A GPT-2 family folder (config.json + model.safetensors, plus vocab.json and merges.txt for its tokenizer). */
export function ImportBase({ open, onClose }: { open: boolean; onClose: () => void }) {
  const f = useFields({ dir: "", name: "", ctx: "256", lic: false });
  const imp = useImportBase(),
    name = f.v.name.trim();
  const done = () => {
    imp.reset();
    onClose();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && done()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Import a base model</DialogTitle>
          <DialogDescription>
            An open checkpoint in a folder on the model server's machine: config.json and model.safetensors, plus vocab.json and merges.txt if it brings its tokenizer.
          </DialogDescription>
        </DialogHeader>
        <Field label="Folder path">
          <Input placeholder="C:/models/gpt2" {...f.bind("dir")} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name">
            <Input placeholder="gpt2-small" {...f.bind("name")} />
          </Field>
          <Field label="Max context to keep" hint="Longer contexts use more memory.">
            <Input type="number" min={16} {...f.bind("ctx")} />
          </Field>
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-primary" {...f.check("lic")} /> The licence of this model allows my use (commercial use, derivatives).
        </label>
        {imp.data && (
          <p className="text-sm text-primary">
            Import started in the background.{" "}
            <Link to="/operations" className="underline">
              Follow it on Operations
            </Link>
            ; the model appears in the list when it finishes.
          </p>
        )}
        <DialogFooter className="items-center">
          <Err m={imp} />
          <Button variant="ghost" onClick={done}>
            {imp.isSuccess ? "Close" : "Cancel"}
          </Button>
          <Button
            disabled={!f.v.dir.trim() || !/^[\w.-]+$/.test(name) || !f.v.lic || imp.isPending}
            onClick={() => imp.mutate({ dir: f.v.dir.trim(), name, maxCtx: f.num("ctx"), licenseOk: f.v.lic })}
          >
            {imp.isPending ? "Importing…" : "Import"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
