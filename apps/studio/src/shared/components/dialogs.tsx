import { useState, useSyncExternalStore } from "react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { t } from "@/shared/i18n/translate";

/** In place of the browser's confirm(), prompt() and alert(): they can be styled, translated, and they show in every browser pane. Call them from anywhere; `<Dialogs />` (once, in the shell) draws them. */
type Req = { id: number; kind: "confirm"; message: string; done: (v: boolean) => void } | { id: number; kind: "text"; message: string; initial: string; done: (v: string | null) => void };
type Toast = { id: number; message: string };

let seq = 0,
  asking: Req[] = [],
  toasts: Toast[] = [];
const listeners = new Set<() => void>(),
  emit = () => listeners.forEach((l) => l()),
  subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

/** Resolves true when confirmed. */
export const confirmAsk = (message: string) =>
  new Promise<boolean>((done) => {
    asking = [...asking, { id: ++seq, kind: "confirm", message, done }];
    emit();
  });
/** Resolves with what was typed, or null when cancelled. */
export const promptAsk = (message: string, initial = "") =>
  new Promise<string | null>((done) => {
    asking = [...asking, { id: ++seq, kind: "text", message, initial, done }];
    emit();
  });
/** A short message that goes away by itself. */
export const toast = (message: string) => {
  const id = ++seq;
  toasts = [...toasts, { id, message }];
  emit();
  setTimeout(() => {
    toasts = toasts.filter((x) => x.id !== id);
    emit();
  }, 6000);
};

const DANGER = /^(delete|remove|stop|discard|revoke|empty|switch)\b/i;

function Ask({ req }: { req: Req }) {
  const [text, setText] = useState(req.kind === "text" ? req.initial : "");
  const close = (ok: boolean) => {
    asking = asking.filter((r) => r.id !== req.id);
    emit();
    if (req.kind === "confirm") req.done(ok);
    else req.done(ok && text.trim() ? text.trim() : null);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && close(false)}>
      <DialogContent className="sm:max-w-md">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            close(true);
          }}
        >
          <DialogHeader>
            <DialogTitle>{req.kind === "text" ? t(req.message) : t("Please confirm")}</DialogTitle>
            {req.kind === "confirm" && <DialogDescription className="whitespace-pre-line">{t(req.message)}</DialogDescription>}
          </DialogHeader>
          {req.kind === "text" && <Input autoFocus value={text} onChange={(e) => setText(e.target.value)} onFocus={(e) => e.currentTarget.select()} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t("Cancel")}
            </Button>
            <Button type="submit" autoFocus={req.kind === "confirm"} variant={req.kind === "confirm" && DANGER.test(req.message) ? "destructive" : "default"}>
              {t(req.kind === "confirm" ? "Confirm" : "OK")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function Dialogs() {
  const a = useSyncExternalStore(subscribe, () => asking),
    ts = useSyncExternalStore(subscribe, () => toasts),
    first = a[0];
  return (
    <>
      {first && <Ask key={first.id} req={first} />}
      <div className="pointer-events-none fixed right-4 bottom-4 z-[60] grid max-w-sm gap-2">
        {ts.map((x) => (
          <div key={x.id} role="status" className="pointer-events-auto rounded-lg bg-card px-4 py-3 text-sm shadow-lg ring-1 ring-border animate-in fade-in-0 slide-in-from-bottom-2">
            {t(x.message)}
          </div>
        ))}
      </div>
    </>
  );
}
