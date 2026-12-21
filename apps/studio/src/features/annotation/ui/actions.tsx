import { RowActions } from "@/shared/components/row-actions";
import { Eye, Trash2 } from "lucide-react";
import { Button } from "@/shared/ui/button";

export const Actions = ({ onView, onDelete, busy }: { onView: () => void; onDelete: () => void; busy: boolean }) => (
  <RowActions>
    <Button size="sm" variant="ghost" className="h-7 px-2" onClick={onView}>
      <Eye /> View
    </Button>
    <Button size="sm" variant="ghost" className="h-7 px-2 text-destructive hover:bg-destructive/15" disabled={busy} onClick={onDelete}>
      <Trash2 /> Delete
    </Button>
  </RowActions>
);
