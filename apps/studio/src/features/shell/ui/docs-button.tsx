import { Link, useLocation } from "@tanstack/react-router";
import { CircleHelp } from "lucide-react";
import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { PAGES } from "@/features/shell/domain/pages";
import { currentPage } from "@/features/shell/helpers/current-page";

export function DocsButton() {
  const [open, setOpen] = useState(false),
    here = useLocation().pathname;
  const current = currentPage(here);
  return (
    <>
      <Button variant="ghost" size="icon" aria-label="Help" title="How this page works" onClick={() => setOpen(true)}>
        <CircleHelp />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>How jabuti works</DialogTitle>
            <DialogDescription>Each page is one step. Work from the top down: what you do early shapes everything after it.</DialogDescription>
          </DialogHeader>
          <p className="rounded-md border bg-muted px-3 py-2 text-sm">
            <b>Data</b> (Entries) → <b>Mix</b> (Mixtures, Tokenizers) → <b>Train</b> → <b>Check</b> (Evaluation, Performance) → <b>Use</b> (Generate)
          </p>
          {current && (
            <p className="text-xs text-muted-foreground">
              You are on <b className="text-primary">{current.title}</b>, highlighted below.
            </p>
          )}
          <div className="grid gap-3">
            {PAGES.map((p, i) => (
              <section
                key={p.to}
                ref={p === current ? (el) => el?.scrollIntoView({ block: "center" }) : undefined}
                className={`grid gap-1 rounded-lg border p-3 ${p === current ? "border-primary bg-primary/5" : ""}`}
              >
                <h3 className="font-semibold">
                  <Link to={p.to} onClick={() => setOpen(false)} className="hover:underline">
                    <span className="mr-2 text-muted-foreground">{i + 1}</span>
                    {p.title}
                  </Link>
                </h3>
                <p className="text-sm">{p.does}</p>
                <p className="text-sm text-muted-foreground">
                  <b className="font-medium text-foreground">Effect on the process:</b> {p.affects}
                </p>
              </section>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
