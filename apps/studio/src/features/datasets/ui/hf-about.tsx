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
            sample.data.rows.map((r, i) => (
              <pre key={i} className="max-h-40 overflow-auto whitespace-pre-wrap break-words border-b py-2 font-mono text-xs last:border-0">
                {r}
              </pre>
            ))
          )}
        </section>
      )}
    </div>
  );
}
