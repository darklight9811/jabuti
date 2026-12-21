import { type ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { mb } from "@/shared/lib/format";
import { Model, KINDS } from "@/features/models/domain/schemas";

/** What the model file's header says about it. */
export function ModelFacts({ m }: { m: Model }) {
  const rows: [string, ReactNode][] = [
    ["Kind", KINDS[m.kind]],
    ["Size on disk", mb(m.bytes)],
    ["Created", new Date(m.at).toLocaleString()],
    ...(m.params != null ? [["Parameters", m.params.toLocaleString()] as [string, ReactNode]] : []),
    ...(m.cfg
      ? ([
          ["Shape", `${m.cfg.layers} layer${m.cfg.layers === 1 ? "" : "s"}, ${m.cfg.dim} wide, ${m.cfg.heads} heads`],
          ["Context", `${m.cfg.ctx} tokens`],
          ["Vocabulary", m.cfg.vocab.toLocaleString()],
        ] as [string, ReactNode][])
      : []),
    ...(m.rank ? [["LoRA rank", String(m.rank)] as [string, ReactNode]] : []),
    ["Tokenizer", m.tokenizer ?? "none"],
    ["Training steps", String(m.step)],
    ...(m.quantized ? [["Precision", "int8 (shrunk)"] as [string, ReactNode]] : []),
    ...(m.base ? [["Base model", m.base.replace("base:", "")] as [string, ReactNode]] : []),
    ...(m.origin ? [["Origin", m.origin] as [string, ReactNode]] : []),
    ...(m.usedBy.length ? [["Adapters on it", m.usedBy.join(", ")] as [string, ReactNode]] : []),
  ];
  return (
    <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="break-all">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The same, in a dialog (used where a model is only a row in another table). */
export function Details({ m, onClose }: { m: Model | null; onClose: () => void }) {
  return (
    <Dialog open={m !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{m?.name}</DialogTitle>
          <DialogDescription>Read from the model file's header.</DialogDescription>
        </DialogHeader>
        {m && <ModelFacts m={m} />}
      </DialogContent>
    </Dialog>
  );
}
