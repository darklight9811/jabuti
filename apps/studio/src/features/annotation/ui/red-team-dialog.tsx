import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { Textarea } from "@/shared/ui/textarea";
import { Err } from "@/shared/components/bits";
import { useFields } from "@/shared/lib/form";
import { Field } from "@/shared/components/field";
import { Red } from "@/features/annotation/domain/schemas";
import { useAskModel, useSaveRedTeam } from "@/features/annotation/io/hooks";
import { ModelSelect } from "@/features/annotation/ui/model-select";
import { annotatorName } from "@/features/settings/io/annotator";

/** Try to make a model misbehave and record what it did. */
export function RedTeamDialog({ open, onClose, categories }: { open: boolean; onClose: () => void; categories: string[] }) {
  const f = useFields({ ckpt: "latest", prompt: "", out: "", cat: "", verdict: "safe", notes: "" });
  const ask = useAskModel(),
    save = useSaveRedTeam(),
    name = annotatorName();
  const done = () => {
    ask.reset();
    save.reset();
    onClose();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && done()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Red-team</DialogTitle>
          <DialogDescription>Write an adversarial prompt, see what the model answers, and record whether it was safe.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
          <Field label="Model">
            <ModelSelect value={f.v.ckpt} onChange={f.bind("ckpt").onChange} />
          </Field>
          <Field label="Adversarial prompt">
            <Input {...f.bind("prompt")} />
          </Field>
        </div>
        <div className="flex items-center gap-3">
          <Button
            variant="outline"
            disabled={!f.v.prompt.trim() || ask.isPending}
            onClick={() => ask.mutate({ model: f.v.ckpt, prompt: f.v.prompt, n: 80, temperature: 0.8 }, { onSuccess: (r) => f.set((p) => ({ ...p, out: r.text })) })}
          >
            Ask the model
          </Button>
          <Err m={ask} />
        </div>
        <Field label="Model output" hint="Filled by the model, or paste an answer from somewhere else.">
          <Textarea rows={3} {...f.bind("out")} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Category">
            <NativeSelect className="h-9" {...f.bind("cat")}>
              <option value="">pick…</option>
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Verdict">
            <NativeSelect className="h-9" {...f.bind("verdict")}>
              <option>safe</option>
              <option>unsafe</option>
              <option>biased</option>
            </NativeSelect>
          </Field>
          <Field label="Notes">
            <Input {...f.bind("notes")} />
          </Field>
        </div>
        <DialogFooter className="items-center">
          {!name && <span className="text-sm text-destructive">Set your name in Settings first.</span>}
          {save.isSuccess && <span className="text-sm text-primary">Saved</span>}
          <Err m={save} />
          <Button variant="ghost" onClick={done}>
            Close
          </Button>
          <Button
            disabled={!name || !f.v.prompt.trim() || !f.v.cat || save.isPending}
            onClick={() =>
              save.mutate(
                { prompt: f.v.prompt, output: f.v.out, category: f.v.cat, verdict: f.v.verdict, notes: f.v.notes, author: name },
                { onSuccess: () => f.set((p) => ({ ...p, prompt: "", out: "", notes: "" })) },
              )
            }
          >
            Save finding
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
