import { Button } from "@/shared/ui/button";
import { useQuality } from "@/features/datasets/io/hooks";

/** A quality score, coloured: good from 80, poor under 50. */
export const Score = ({ value, className = "" }: { value: number; className?: string }) => (
  <span className={`tabular-nums ${value >= 80 ? "text-[#8fe388]" : value >= 50 ? "text-[#e6b35a]" : "text-destructive"} ${className}`}>{value}</span>
);

/** The score in the datasets table; a text dataset not yet checked (or changed since) can be checked from there. */
export function ScoreCell({ d }: { d: { id: string; modality: string; score?: number | null } }) {
  const quality = useQuality(d.id);
  if (d.score != null) return <Score value={d.score} />;
  if (d.modality !== "text") return <span className="text-muted-foreground">–</span>;
  return (
    <Button size="sm" variant="ghost" className="h-7 px-2" disabled={quality.isPending} title={quality.error?.message} onClick={() => quality.mutate(undefined)}>
      {quality.isPending ? "Checking..." : quality.error ? <span className="text-destructive">Failed</span> : "Check"}
    </Button>
  );
}
