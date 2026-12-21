import { useNavigate } from "@tanstack/react-router";
import { Settings } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/dropdown-menu";
import { useStartHfImport, useSwitchToStream } from "@/features/datasets/io/hooks";
import { useSources } from "@/features/workspace/io/hooks";

/** Next to the title of a Hugging Face dataset: switch between reading it from there (streamed) and keeping a copy in the workspace. */
export function HfMenu({ id, streamed, license }: { id: string; streamed: boolean; license: string | null }) {
  const src = useSources().find((s) => s.id === id),
    go = useNavigate(),
    copy = useStartHfImport(),
    stream = useSwitchToStream();
  const toCopy = () => {
    if (!src?.dataset || !src.config || !src.split) return;
    if (
      !confirm(
        `Copy ${src.dataset} (${src.config}/${src.split}) into the workspace? The text is stored on the model server's disk. It keeps streaming until the copy is done; follow it under Datasets.`,
      )
    )
      return;
    copy.mutate({ name: id, dataset: src.dataset, config: src.config, split: src.split, column: src.column ?? "", license: license ?? undefined, replace: true } as never, {
      onSuccess: () => void go({ to: "/datasets" }),
    });
  };
  const toStream = () => confirm(`Stream ${id} from Hugging Face instead? Its copy on this server's disk is deleted (you can copy it again later).`) && stream.mutate({ name: id } as never);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="ml-2 align-middle text-muted-foreground" aria-label="Dataset settings">
          <Settings />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="text-base font-normal">
        {streamed ? <DropdownMenuItem onSelect={toCopy}>Copy into the workspace (in-house)</DropdownMenuItem> : <DropdownMenuItem onSelect={toStream}>Stream from Hugging Face</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
