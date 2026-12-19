import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Err } from "@/shared/components/bits";
import { DataTable } from "@/shared/components/data-table";
import { useFields } from "@/shared/lib/form";
import { Field } from "@/shared/components/field";
import { useEfficiency } from "@/features/tokenizers/io/hooks";

/** Tokens per character of every text tokenizer on a PT, an EN and a code snippet. */
export function EfficiencyDialog({ open, ids, onClose }: { open: boolean; ids: string[]; onClose: () => void }) {
  const f = useFields({ pt: "A educação e a informação chegam à população.", en: "Education and information reach the people.", code: "const r = items.map((x) => add(x.a, x.b));" });
  const eff = useEfficiency();
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Compare efficiency</DialogTitle>
          <DialogDescription>Tokens per character of every text tokenizer on three snippets. Lower is better.</DialogDescription>
        </DialogHeader>
        <Field label="Portuguese">
          <Input {...f.bind("pt")} />
        </Field>
        <Field label="English">
          <Input {...f.bind("en")} />
        </Field>
        <Field label="Code">
          <Input {...f.bind("code")} />
        </Field>
        <div className="flex items-center gap-3">
          <Button disabled={eff.isPending} onClick={() => eff.mutate({ ids, texts: { pt: f.v.pt, en: f.v.en, code: f.v.code } })}>
            Run
          </Button>
          <Err m={eff} />
        </div>
        {eff.data && (
          <DataTable
            rows={eff.data.map((x) => ({ id: x.id, pt: x.tokensPerChar.pt?.toFixed(3), en: x.tokensPerChar.en?.toFixed(3), code: x.tokensPerChar.code?.toFixed(3) }))}
            cols={[
              ["id", "tokenizer"],
              ["pt", "PT"],
              ["en", "EN"],
              ["code", "code"],
            ]}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
