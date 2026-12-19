import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Label } from "@/shared/ui/label";
import { Task, KIND } from "@/features/evals/domain/schemas";

export function TaskDialog({ t, onClose }: { t: Task | null; onClose: () => void }) {
  return (
    <Dialog open={t !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="font-mono">{t?.id}</DialogTitle>
          <DialogDescription>{t && `${t.family ?? "general"} · ${KIND[t.kind] ?? t.kind} · ${t.n} items`}</DialogDescription>
        </DialogHeader>
        <div className="grid max-h-[60vh] gap-3 overflow-auto [color-scheme:dark]">
          {!!t?.sample?.length && (
            <div className="grid gap-1.5">
              <Label>First items</Label>
              <pre className="whitespace-pre-wrap">{t.sample.map((x) => JSON.stringify(x)).join("\n")}</pre>
            </div>
          )}
          {!!t?.rejected?.length && (
            <div className="grid gap-1.5">
              <Label className="text-amber-500">Left out ({t.rejected.length})</Label>
              <pre className="whitespace-pre-wrap">
                {t.rejected
                  .slice(0, 20)
                  .map((r) => `${r.file}:${r.line}  ${r.reason}`)
                  .join("\n")}
              </pre>
            </div>
          )}
          {t && !t.sample?.length && !t.rejected?.length && <p className="text-sm text-muted-foreground">No items.</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
