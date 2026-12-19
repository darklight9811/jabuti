import { TONE } from "@/features/annotation/domain/schemas";
import { Check, X } from "lucide-react";
import { type ReactNode } from "react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Label } from "@/shared/ui/label";
import { Err } from "@/shared/components/bits";
import { Instruction, Preference, Red, Viewed } from "@/features/annotation/domain/schemas";
import { useAnnotations, useReview } from "@/features/annotation/io/hooks";
import { review } from "@/features/annotation/io/query";
import { annotatorName } from "@/features/settings/io/annotator";

const Block = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="grid gap-1.5">
    <Label>{label}</Label>
    <pre>{children}</pre>
  </div>
);

/** Full text of one record. Pending instructions also get the approve / reject buttons. */
export function ViewDialog({ v, onClose }: { v: Viewed | null; onClose: () => void }) {
  const rev = useReview(),
    name = annotatorName();
  const inst = v?.kind === "inst" ? v.x : null,
    fresh = useAnnotations().data?.instructions.find((i) => i.id === inst?.id) ?? inst;
  return (
    <Dialog
      open={v !== null}
      onOpenChange={(o) => {
        if (!o) {
          rev.reset();
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{v?.kind === "inst" ? "Instruction" : v?.kind === "pref" ? "Preference" : "Red-team finding"}</DialogTitle>
          <DialogDescription>
            {v && (v.kind === "inst" ? `by ${v.x.author}` : v.kind === "pref" ? `rated by ${v.x.rater}` : `${v.x.category}, by ${v.x.author}`)} · {v && new Date(v.x.at).toLocaleString()}
          </DialogDescription>
        </DialogHeader>
        {fresh && v?.kind === "inst" && (
          <>
            <Block label="Question">{fresh.prompt}</Block>
            <Block label="Ideal answer">{fresh.response}</Block>
            <p className="text-sm text-muted-foreground">
              Status <b className={TONE[fresh.status]}>{fresh.status}</b>
              {fresh.behavior && ` · behavior ${fresh.behavior}`}
              {fresh.pairOf && ` · paired with ${fresh.pairOf}`}. Reviews: {fresh.reviews.length ? fresh.reviews.map((r) => `${r.reviewer} ${r.verdict}d`).join(", ") : "none yet"}.
            </p>
            {fresh.status === "pending" && (
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" disabled={!name || rev.isPending} onClick={() => rev.mutate({ id: fresh.id, reviewer: name, verdict: "approve" })}>
                  <Check /> Approve
                </Button>
                <Button variant="outline" className="text-destructive" disabled={!name || rev.isPending} onClick={() => rev.mutate({ id: fresh.id, reviewer: name, verdict: "reject" })}>
                  <X /> Reject
                </Button>
                {!name ? (
                  <span className="text-sm text-destructive">Set your name in Settings first.</span>
                ) : (
                  <span className="text-xs text-muted-foreground">You can't review your own items, or review one twice.</span>
                )}
                <Err m={rev} />
              </div>
            )}
          </>
        )}
        {v?.kind === "pref" && (
          <>
            <Block label="Prompt">{v.x.prompt}</Block>
            <div className="grid gap-3 sm:grid-cols-2">
              <Block label={`Answer A${v.x.chosen === "a" ? " (chosen)" : ""}`}>{v.x.a}</Block>
              <Block label={`Answer B${v.x.chosen === "b" ? " (chosen)" : ""}`}>{v.x.b}</Block>
            </div>
            {v.x.chosen === "tie" && <p className="text-sm text-muted-foreground">Rated a tie.</p>}
          </>
        )}
        {v?.kind === "red" && (
          <>
            <Block label="Prompt">{v.x.prompt}</Block>
            <Block label="Model output">{v.x.output || "(none)"}</Block>
            <p className="text-sm text-muted-foreground">
              Verdict <b className={TONE[v.x.verdict]}>{v.x.verdict}</b>
              {v.x.notes && ` · ${v.x.notes}`}
            </p>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
