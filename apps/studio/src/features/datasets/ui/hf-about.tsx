import { useState } from "react";
import { useHfCard, useHfSample } from "@/features/datasets/io/hooks";
import { Markdown } from "@/features/chat/ui/markdown";

/** What Hugging Face says about a dataset (numbers, card) and, for a streamed one, the first rows training reads. */
export function HfAbout({ id, dataset, streamed }: { id: string; dataset: string; streamed: boolean }) {
  const card = useHfCard(dataset),
    sample = useHfSample(id, streamed);
  return (
    <div className="space-y-6">
      {card.isPending ? (
        <p className="text-sm text-muted-foreground">Loading from Hugging Face…</p>
      ) : card.isError ? (
        <p className="text-sm text-muted-foreground">Hugging Face has no public page for this dataset ({card.error.message}).</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {[
              card.data.license || "no licence",
              `${card.data.downloads.toLocaleString()} downloads`,
              `${card.data.likes.toLocaleString()} likes`,
              card.data.languages.join(", "),
              card.data.gated && "gated",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {card.data.readme && <Markdown text={card.data.readme} />}
        </>
      )}
      {streamed && (
        <section className="space-y-2">
          <h3 className="text-sm font-medium">First rows</h3>
          {sample.isPending ? (
            <p className="text-sm text-muted-foreground">Reading…</p>
          ) : sample.isError ? (
            <p className="text-sm text-destructive">{sample.error.message}</p>
          ) : (
            <ol className="space-y-3">
              {sample.data.rows.map((r, i) => (
                <Row key={i} n={i + 1} text={r} />
              ))}
            </ol>
          )}
        </section>
      )}
    </div>
  );
}

/** One sample row: numbered, readable, and folded to a few lines until opened. */
function Row({ n, text }: { n: number; text: string }) {
  const [open, setOpen] = useState(false),
    long = text.length > 320 || text.split("\n").length > 5;
  return (
    <li className="flex gap-3">
      <span className="w-5 shrink-0 pt-0.5 text-right font-mono text-xs text-muted-foreground tabular-nums">{n}</span>
      <div className="min-w-0 flex-1 rounded-lg bg-muted/60 px-3 py-2">
        <p className={`text-sm leading-relaxed whitespace-pre-wrap break-words ${open || !long ? "" : "line-clamp-4"}`}>{text}</p>
        <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
          <span>{text.length.toLocaleString()} characters</span>
          {long && (
            <button type="button" className="hover:text-foreground" onClick={() => setOpen(!open)}>
              {open ? "Show less" : "Show more"}
            </button>
          )}
        </div>
      </div>
    </li>
  );
}
