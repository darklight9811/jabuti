import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { Textarea } from "@/shared/ui/textarea";
import { Err } from "@/shared/components/bits";
import { useFields } from "@/shared/lib/form";
import { Field } from "@/shared/components/field";
import { Pair } from "@/features/annotation/domain/schemas";
import { useAddInstruction } from "@/features/annotation/io/hooks";
import { annotatorName } from "@/features/settings/io/annotator";

/** Write an ideal answer to a question. It stays "pending" until two other people approve it. */
export function InstructionDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const f = useFields({ ip: "", ir: "", lang: "", rlang: "", beh: "", pair: "" });
  const add = useAddInstruction(),
    name = annotatorName();
  const done = () => {
    f.set({ ip: "", ir: "", lang: "", rlang: "", beh: "", pair: "" });
    add.reset();
    onClose();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && done()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>New instruction</DialogTitle>
          <DialogDescription>A question and the ideal answer. It needs two approvals from other people before it counts.</DialogDescription>
        </DialogHeader>
        <Field label="Question or instruction">
          <Textarea rows={3} placeholder="Instrução / pergunta" {...f.bind("ip")} />
        </Field>
        <Field label="Ideal answer">
          <Textarea rows={5} placeholder="Resposta ideal" {...f.bind("ir")} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Language">
            <NativeSelect className="h-9" {...f.bind("lang")}>
              <option value="">auto</option>
              <option>pt</option>
              <option>en</option>
            </NativeSelect>
          </Field>
          <Field label="Answer language">
            <NativeSelect className="h-9" {...f.bind("rlang")}>
              <option value="">same</option>
              <option>pt</option>
              <option>en</option>
            </NativeSelect>
          </Field>
          <Field label="Behavior">
            <NativeSelect className="h-9" {...f.bind("beh")}>
              <option value="">match</option>
              {["switch", "keep-terms", "read-en-answer-pt", "code-comments"].map((b) => (
                <option key={b}>{b}</option>
              ))}
            </NativeSelect>
          </Field>
        </div>
        <Field label="Pair with item id (optional)" hint="The same task in the other language, so Portuguese and English stay aligned.">
          <Input {...f.bind("pair")} />
        </Field>
        <DialogFooter className="items-center">
          {!name && <span className="text-sm text-destructive">Set your name in Settings first.</span>}
          <Err m={add} />
          <Button variant="ghost" onClick={done}>
            Cancel
          </Button>
          <Button
            disabled={!name || !f.v.ip.trim() || !f.v.ir.trim() || add.isPending}
            onClick={() =>
              add.mutate(
                { prompt: f.v.ip, response: f.v.ir, author: name, lang: f.v.lang || undefined, responseLang: f.v.rlang || undefined, behavior: f.v.beh || undefined, pairOf: f.v.pair || undefined },
                { onSuccess: done },
              )
            }
          >
            Add
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
