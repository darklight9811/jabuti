import { type } from "arktype";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { Err } from "@/shared/components/bits";
import { useFields } from "@/shared/lib/form";
import { Field } from "@/shared/components/field";
import { Trained } from "@/features/tokenizers/domain/schemas";
import { useTrainTokenizer } from "@/features/tokenizers/io/hooks";
import { parseMix } from "@/features/tokenizers/helpers/pieces";
import { sources } from "@/features/workspace/io/collections";
import { useServerState } from "@/features/workspace/io/hooks";

/** Train a BPE tokenizer from a text source, a mixture or a typed weighted mix (optionally optionally extending an existing one). */
export function TrainDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data } = useServerState();
  const f = useFields({ src: "", mixture: "", name: "ptbr", vocab: "1000", mix: "", extend: "" });
  const src = f.v.src || data?.workspace.sources.find((s) => s.modality === "text")?.id || "";
  const train = useTrainTokenizer();
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          train.reset();
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>New tokenizer</DialogTitle>
          <DialogDescription>Learns BPE merges from text datasets (first 5M characters of each), so your language needs fewer tokens per word.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={(e) => e.preventDefault()}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name">
              <Input {...f.bind("name")} />
            </Field>
            <Field label="Vocabulary size">
              <Input type="number" min={300} {...f.bind("vocab")} />
            </Field>
          </div>
          <Field label="Dataset">
            <NativeSelect className="h-9" {...f.bind("src")} value={src}>
              {data?.workspace.sources
                .filter((s) => s.modality === "text")
                .map((s) => (
                  <option key={s.id}>{s.id}</option>
                ))}
            </NativeSelect>
          </Field>
          <Field label="Mixture (optional)" hint="Trains on the mixture's text datasets, with its shares. Overrides the dataset above.">
            <NativeSelect className="h-9" {...f.bind("mixture")}>
              <option value="">No, use the dataset</option>
              {data?.workspace.mixtures.map((m) => (
                <option key={m.id}>{m.id}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Weighted mix (optional)" hint="Overrides the dataset and mixture above. Format dataset:weight, comma separated.">
            <Input placeholder="pt:3, en:1, code:1" {...f.bind("mix")} />
          </Field>
          <Field label="Extend an existing tokenizer (optional)" hint="Keeps its token ids and adds new merges.">
            <NativeSelect className="h-9" {...f.bind("extend")}>
              <option value="">No, train from scratch</option>
              {data?.tokenizers
                .filter((t) => t.id.startsWith("bpe/"))
                .map((t) => (
                  <option key={t.id}>{t.id}</option>
                ))}
            </NativeSelect>
          </Field>
        </form>
        {train.data && (
          <p className="text-sm text-primary">
            Trained <b>{train.data.id}</b>: vocab {train.data.vocab} from {train.data.chars.toLocaleString()} characters.
          </p>
        )}
        <DialogFooter className="items-center">
          <Err m={train} />
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button
            disabled={train.isPending || !f.v.name.trim() || (!src && !f.v.mix.trim() && !f.v.mixture)}
            onClick={() => train.mutate({ source: src, mixture: f.v.mix.trim() ? "" : f.v.mixture, name: f.v.name.trim(), vocab: f.num("vocab"), extend: f.v.extend, sources: parseMix(f.v.mix) })}
          >
            Train
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
