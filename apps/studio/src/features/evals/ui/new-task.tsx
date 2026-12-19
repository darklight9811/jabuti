import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { Textarea } from "@/shared/ui/textarea";
import { Err } from "@/shared/components/bits";
import { useFields } from "@/shared/lib/form";
import { Field } from "@/shared/components/field";
import { useAddTask } from "@/features/evals/io/hooks";
import { lower } from "@/features/evals/helpers/score";

const SAMPLE = {
  short: "Qual é a capital do Brasil? => Brasília | brasilia\nQuanto é 2 + 2? => 4 | quatro",
  choice: "Qual destes é um mamífero? => peixe | baleia | tubarão => 2\nQual é a maior cor do arco-íris? => vermelho | azul => 1",
  text: "O jabuti é um réptil de casco alto e andar lento.\nA tartaruga vive muito tempo.",
};
const HELP = {
  short: "One per line: question => answer | other accepted answer",
  choice: "One per line: question => option | option | option => number of the right option (1 is the first)",
  text: "One text per line. The model is scored by perplexity: lower is better.",
};

/** Write a small task by hand: one line per item, turned into the task file on the server. */
export function NewTask({ open, onClose }: { open: boolean; onClose: () => void }) {
  const f = useFields({ id: "", kind: "short", text: "" }),
    add = useAddTask();
  const kind = f.v.kind as keyof typeof HELP;
  const parse = () =>
    f.v.text
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        if (kind === "text") return { text: l };
        const p = l.split("=>").map((x) => x.trim()),
          alts = (x?: string) =>
            (x ?? "")
              .split("|")
              .map((y) => y.trim())
              .filter(Boolean);
        if (kind === "short") return { prompt: p[0]!, answers: alts(p[1]) };
        return { prompt: p[0]!, choices: alts(p[1]), answer: +(p[2] ?? "") - 1 };
      });
  const done = () => {
    add.reset();
    f.set({ id: "", kind: "short", text: "" });
    onClose();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && done()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>New evaluation task</DialogTitle>
          <DialogDescription>
            A set of questions every model is scored on. It is saved as a file in <code>data/evals</code> on the model server and picked up by the next evaluation.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name">
            <Input placeholder="my-questions" {...f.bind("id")} />
          </Field>
          <Field label="Kind">
            <NativeSelect className="h-9" {...f.bind("kind")}>
              <option value="short">Short answer</option>
              <option value="choice">Multiple choice</option>
              <option value="text">Perplexity on texts</option>
            </NativeSelect>
          </Field>
        </div>
        <Field label="Items" hint={HELP[kind]}>
          <Textarea rows={7} className="font-mono text-xs" placeholder={SAMPLE[kind]} {...f.bind("text")} />
        </Field>
        <DialogFooter className="items-center">
          <Err m={add} />
          <Button variant="ghost" onClick={done}>
            Cancel
          </Button>
          <Button disabled={!/^[\w-]{1,40}$/.test(f.v.id) || !f.v.text.trim() || add.isPending} onClick={() => add.mutate({ id: f.v.id, items: parse() }, { onSuccess: done })}>
            Create task
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
