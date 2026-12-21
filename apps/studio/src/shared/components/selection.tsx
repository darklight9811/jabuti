import { confirmAsk } from "@/shared/components/dialogs";
import { Trash2, X } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { Button } from "@/shared/ui/button";
import { TableCell, TableHead } from "@/shared/ui/table";

/** Which rows of a table are ticked. `keys` are the rows now shown: a row that goes away is unticked. */
export function useSelection(keys: string[]) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const selected = useMemo(() => keys.filter((k) => picked.has(k)), [keys, picked]);
  const toggle = useCallback(
    (k: string) =>
      setPicked((p) => {
        const n = new Set(p);
        if (!n.delete(k)) n.add(k);
        return n;
      }),
    [],
  );
  const all = !!keys.length && selected.length === keys.length;
  return {
    selected,
    has: (k: string) => picked.has(k),
    toggle,
    all,
    some: selected.length > 0 && !all,
    toggleAll: () => setPicked(all ? new Set() : new Set(keys)),
    clear: () => setPicked(new Set()),
  };
}
export type Selection = ReturnType<typeof useSelection>;

/** The first header cell: ticks every row. */
export const SelectHead = ({ sel }: { sel: Selection }) => (
  <TableHead className="w-px">
    <input
      type="checkbox"
      aria-label="Select all"
      className="size-3.5 accent-primary"
      checked={sel.all}
      ref={(el) => {
        if (el) el.indeterminate = sel.some;
      }}
      onChange={sel.toggleAll}
    />
  </TableHead>
);
/** The first cell of a row; `disabled` for a row that cannot be deleted. */
export const SelectCell = ({ sel, id, disabled }: { sel: Selection; id: string; disabled?: boolean }) => (
  <TableCell className="w-px">
    <input type="checkbox" aria-label={`Select ${id}`} className="size-3.5 accent-primary disabled:opacity-30" disabled={disabled} checked={sel.has(id)} onChange={() => sel.toggle(id)} />
  </TableCell>
);

/**
 * Shown above a table (always, so ticking a row moves nothing): how many rows are ticked, and one button that deletes them all after one question.
 * `remove` deletes one row; they go one after another, and failures are listed. `removeAll` instead deletes them in one go, for what is saved as a whole list.
 */
export function SelectionBar({
  sel,
  what,
  remove,
  removeAll,
  warn,
}: {
  sel: Selection;
  what: string;
  remove?: (key: string) => Promise<unknown>;
  removeAll?: (keys: string[]) => Promise<unknown>;
  warn?: string;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const n = sel.selected.length,
    go = async () => {
      if (!(await confirmAsk(`Delete ${n} ${what}?${warn ? ` ${warn}` : ""}`))) return;
      setBusy(true);
      setError("");
      const failed: string[] = [];
      if (removeAll) await removeAll(sel.selected).catch((e: Error) => failed.push(e.message));
      else for (const k of sel.selected) await remove!(k).catch((e: Error) => failed.push(`${k}: ${e.message}`));
      setBusy(false);
      sel.clear();
      if (failed.length) setError(`${failed.length} not deleted: ${failed.join("; ")}`);
    };
  return (
    // nothing ticked: the bar is there (so nothing moves when you tick) but not seen
    <div className={`space-y-1 ${n ? "" : "invisible"}`}>
      <div className="flex items-center gap-2 px-3 text-sm">
        {n ? <span className="font-medium">{n} selected</span> : <span className="text-muted-foreground">None selected</span>}
        <Button size="sm" variant="destructive" className="ml-auto h-7" disabled={busy || !n} onClick={go}>
          <Trash2 /> {busy ? "Deleting…" : "Delete selected"}
        </Button>
        <Button size="icon" variant="ghost" className="size-7" aria-label="Clear selection" disabled={busy || !n} onClick={sel.clear}>
          <X />
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
