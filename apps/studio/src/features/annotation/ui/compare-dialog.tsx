import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { Err } from "@/shared/components/bits";
import { useFields } from "@/shared/lib/form";
import { Field } from "@/shared/components/field";
import { useAskPair, useSavePreference } from "@/features/annotation/io/hooks";
import { ModelSelect } from "@/features/annotation/ui/model-select";
import { annotatorName } from "@/features/settings/io/annotator";

/** Ask a model for two answers and pick the better one: the raw material for preference tuning. */
export function CompareDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const f = useFields({ ckpt: "latest", prompt: "" });
  const pair = useAskPair(),
    pref = useSavePreference(),
    name = annotatorName();
  const done = () => {
    pair.reset();
    pref.reset();
    onClose();
  };
  const pick = (c: string) =>
    pref.mutate(
      { prompt: f.v.prompt, a: pair.data!.a, b: pair.data!.b, chosen: c, rater: name },
      {
        onSuccess: () => {
          pair.reset();
          f.set((p) => ({ ...p, prompt: "" }));
        },
      },
    );
  return (
    <Dialog open={open} onOpenChange={(o) => !o && done()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Compare answers</DialogTitle>
          <DialogDescription>The model writes two different answers to your prompt. Pick the better one, or call it a tie.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
          <Field label="Model">
            <ModelSelect value={f.v.ckpt} onChange={f.bind("ckpt").onChange} />
          </Field>
          <Field label="Prompt">
            <Input {...f.bind("prompt")} />
          </Field>
        </div>
        <div className="flex items-center gap-3">
          <Button disabled={!f.v.prompt.trim() || pair.isPending} onClick={() => pair.mutate({ ckpt: f.v.ckpt, prompt: f.v.prompt })}>
            Generate two answers
          </Button>
          <Err m={pair} />
        </div>
        {pair.data && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label>Answer A</Label>
                <pre>{pair.data.a}</pre>
              </div>
              <div className="grid gap-1.5">
                <Label>Answer B</Label>
                <pre>{pair.data.b}</pre>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {[
                ["a", "Prefer A"],
                ["b", "Prefer B"],
                ["tie", "Tie"],
              ].map(([c, t]) => (
                <Button key={c} variant="outline" disabled={!name || pref.isPending} onClick={() => pick(c!)}>
                  {t}
                </Button>
              ))}
              {!name && <span className="text-sm text-destructive">Set your name in Settings first.</span>}
              <Err m={pref} />
            </div>
          </>
        )}
        {pref.isSuccess && <p className="text-sm text-primary">Saved. Write another prompt to keep going.</p>}
      </DialogContent>
    </Dialog>
  );
}
