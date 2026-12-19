import { Gauge } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { NativeSelect } from "@/shared/ui/native-select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/dropdown-menu";
import type { usageOf } from "@/features/chat/helpers/prompt";

const PARTS = [
  ["system", "Instructions", "bg-sky-500"],
  ["tools", "Tools", "bg-amber-500"],
  ["summary", "Summary", "bg-emerald-500"],
  ["history", "Messages", "bg-primary"],
  ["message", "New message", "bg-violet-500"],
  ["reply", "Room for the reply", "bg-muted-foreground/50"],
] as const;

/** How full the model's context window is, and compaction: a summary that takes the place of the earlier conversation. */
export const ContextMenu = ({
  use,
  ctx,
  when,
  compacted,
  canCompact,
  onWhen,
  onCompact,
  onUndo,
}: {
  use: ReturnType<typeof usageOf>;
  /** the model's window in tokens; unknown until it has answered in this chat */
  ctx?: number;
  when: string;
  compacted: boolean;
  canCompact: boolean;
  onWhen: (v: string) => void;
  onCompact: () => void;
  onUndo: () => void;
}) => {
  const pct = ctx ? Math.round((use.total / ctx) * 100) : null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="ghost" className="h-8 px-2" aria-label="Context window">
          <Gauge /> <span className="hidden lg:inline">Context</span>
          {pct !== null && <span className={`text-xs ${pct >= 90 ? "text-destructive" : "text-muted-foreground"}`}>{pct}%</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-80 p-3 text-xs">
        <p className="text-sm font-medium">Context window</p>
        <p className="text-muted-foreground">{ctx ? `About ${use.total} of ${ctx} tokens` : "Send a message to measure it"}</p>
        {ctx && (
          <>
            <div className="my-2 flex h-2 overflow-hidden rounded-full bg-muted">
              {PARTS.map(([k, , color]) => (
                <div key={k} className={color} style={{ width: `${(use[k] / Math.max(ctx, use.total)) * 100}%` }} />
              ))}
            </div>
            {PARTS.map(
              ([k, label, color]) =>
                !!use[k] && (
                  <div key={k} className="flex items-center gap-2 leading-5">
                    <span className={`size-2 rounded-full ${color}`} />
                    <span>{label}</span>
                    <span className="ml-auto text-muted-foreground">{use[k]}</span>
                  </div>
                ),
            )}
          </>
        )}
        <label className="mt-3 flex items-center justify-between gap-2 border-t pt-3">
          Auto-compact
          {/* the menu would otherwise take the keys and the click */}
          <NativeSelect className="h-8 w-44 shrink-0 text-xs" value={when} onChange={(e) => onWhen(e.target.value)} onKeyDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
            <option value="off">Never</option>
            <option value="50">At 50% full</option>
            <option value="75">At 75% full</option>
            <option value="90">At 90% full</option>
          </NativeSelect>
        </label>
        <p className="mt-1 text-muted-foreground">A summary takes the place of the conversation so far. Your messages stay on screen. You can also type /compact, followed by what to keep.</p>
        <div className="mt-2 border-t pt-1">
          <DropdownMenuItem disabled={!canCompact} onSelect={onCompact}>
            Compact now
          </DropdownMenuItem>
          {compacted && <DropdownMenuItem onSelect={onUndo}>Undo compaction</DropdownMenuItem>}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
