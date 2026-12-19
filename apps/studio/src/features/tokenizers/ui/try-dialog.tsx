import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Textarea } from "@/shared/ui/textarea";
import { Err } from "@/shared/components/bits";
import { palette } from "@/shared/components/charts";
import { Field } from "@/shared/components/field";
import { Tok } from "@/features/tokenizers/domain/schemas";
import { useTokenize, useCompareTokenizers } from "@/features/tokenizers/io/hooks";
import { Pieces } from "@/features/tokenizers/ui/pieces";

/** Tokenize a sample with one tokenizer; compare every text tokenizer on it. */
export function TryDialog({ tok, ids, onClose }: { tok: Tok | null; ids: string[]; onClose: () => void }) {
  const [text, setText] = useState("olá, mundo!");
  const run = useTokenize(tok?.id, text);
  const cmp = useCompareTokenizers();
  const max = Math.max(1, ...(cmp.data?.map((y) => y.tokens) ?? []));
  return (
    <Dialog
      open={tok !== null}
      onOpenChange={(o) => {
        if (!o) {
          run.reset();
          cmp.reset();
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="font-mono">{tok?.id}</DialogTitle>
          <DialogDescription>See how this tokenizer cuts a piece of text.</DialogDescription>
        </DialogHeader>
        <Field label="Text">
          <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={run.isPending} onClick={() => run.mutate()}>
            Tokenize
          </Button>
          <Button variant="outline" onClick={() => cmp.mutate({ text, ids })}>
            Compare with all
          </Button>
          {run.error && <span className="text-sm text-destructive">{run.error.message}</span>}
          <Err m={cmp} />
        </div>
        {run.data && <Pieces data={run.data} />}
        {cmp.data?.map((x) => (
          <div className="flex items-center gap-2 text-sm" key={x.id}>
            <span className="w-36 shrink-0 truncate font-mono">{x.id}</span>
            <div className="h-3.5 rounded-sm" style={{ width: `${(x.tokens / max) * 50}%`, background: palette[0] }} />
            <span className="text-muted-foreground">
              {x.tokens} tokens · {x.tokensPerWord.toFixed(2)}/word
            </span>
          </div>
        ))}
      </DialogContent>
    </Dialog>
  );
}
