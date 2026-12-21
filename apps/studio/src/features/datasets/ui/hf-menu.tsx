import { confirmAsk } from "@/shared/components/dialogs";
import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Settings, Trash2, Upload } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/dropdown-menu";
import { useStartHfImport, useSwitchToStream } from "@/features/datasets/io/hooks";
import { removeSource } from "@/features/datasets/app/sources";
import { ExportDialog } from "@/features/hub/ui/export-dialog";
import { useSources } from "@/features/workspace/io/hooks";

/** Next to the title of a Hugging Face dataset: switch between reading it from there (streamed) and keeping a copy in the workspace. */
export function HfMenu({ id, streamed, license }: { id: string; streamed: boolean; license: string | null }) {
  const src = useSources().find((s) => s.id === id),
    go = useNavigate(),
    copy = useStartHfImport(),
    stream = useSwitchToStream(),
    [exporting, setExporting] = useState(false);
  const toCopy = async () => {
    if (!src?.dataset || !src.config || !src.split) return;
    if (
      !(await confirmAsk(
        `Copy ${src.dataset} (${src.config}/${src.split}) into the workspace? The text is stored on the model server's disk. It keeps streaming until the copy is done; follow it under Datasets.`,
      ))
    )
      return;
    copy.mutate({ name: id, dataset: src.dataset, config: src.config, split: src.split, column: src.column ?? "", license: license ?? undefined, replace: true } as never, {
      onSuccess: () => void go({ to: "/datasets" }),
    });
  };
  const toStream = async () =>
    (await confirmAsk(
      `Switch ${id} back to streaming from Hugging Face?\n\nEverything stored locally for it is DELETED: the copied files, and any entry you added, edited or removed since. Only what Hugging Face holds remains, read live while training. A copy made with a row limit would come back as the whole split if you copy it again.`,
    )) && stream.mutate({ name: id } as never);
  const remove = async () => (await confirmAsk(`Remove ${id} from the workspace?${streamed ? "" : " Its files stay on disk."}`)) && (removeSource(id), void go({ to: "/entries" }));
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="ml-auto text-muted-foreground" aria-label="Dataset settings">
            <Settings />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="text-base font-normal">
          {streamed ? (
            <DropdownMenuItem onSelect={toCopy}>Copy into the workspace (in-house)</DropdownMenuItem>
          ) : (
            <>
              <DropdownMenuItem onSelect={() => setExporting(true)}>
                <Upload /> Export to Hugging Face
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={toStream}>Stream from Hugging Face (deletes the local copy)</DropdownMenuItem>
            </>
          )}
          <DropdownMenuItem onSelect={remove} className="text-destructive focus:text-destructive">
            <Trash2 /> Remove dataset
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ExportDialog target={exporting ? { kind: "dataset", name: id } : null} onClose={() => setExporting(false)} />
    </>
  );
}
