import { Eye, Trash2 } from "lucide-react";
import { Button } from "@/shared/ui/button";

export const Actions = ({ onView, onDelete, busy }: { onView: () => void; onDelete: () => void; busy: boolean }) => (
  <div className="flex items-center justify-end gap-1">
    <Button size="sm" variant="ghost" className="h-7 px-2" onClick={onView}>
      <Eye /> View
    </Button>
    <Button size="sm" variant="ghost" className="h-7 px-2 text-destructive hover:bg-destructive/15" disabled={busy} onClick={onDelete}>
      <Trash2 /> Delete
    </Button>
  </div>
);
