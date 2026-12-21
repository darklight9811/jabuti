import { confirmAsk } from "@/shared/components/dialogs";
import { RowActions } from "@/shared/components/row-actions";
import { PageHeader } from "@/features/shell/ui/page-header";
import { BarChart3, Play, Plus, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { SelectCell, SelectHead, SelectionBar, useSelection } from "@/shared/components/selection";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { Err } from "@/shared/components/bits";
import { Tok } from "@/features/tokenizers/domain/schemas";
import { useTokenizers, useRemoveTokenizer } from "@/features/tokenizers/io/hooks";
import { EfficiencyDialog } from "@/features/tokenizers/ui/efficiency-dialog";
import { ExportDialog } from "@/features/hub/ui/export-dialog";
import type { HubTarget } from "@/features/hub/io/query";
import { TrainDialog } from "@/features/tokenizers/ui/train-dialog";
import { TryDialog } from "@/features/tokenizers/ui/try-dialog";
import { Tokenizer } from "@/features/workspace/domain/schemas";

/** All tokenizers: try one, train a new one, compare efficiency, remove trained ones. */
export function Tokenizers() {
  const list = useTokenizers();
  const [trying, setTrying] = useState<Tok | null>(null),
    [training, setTraining] = useState(false),
    [comparing, setComparing] = useState(false);
  const del = useRemoveTokenizer();
  const [exporting, setExporting] = useState<HubTarget | null>(null);
  const free = (t: { custom?: boolean; usedBy: string[] }) => !!t.custom && !t.usedBy.length, // what can be deleted
    sel = useSelection((list.data ?? []).filter(free).map((t) => t.id));
  const textIds = list.data?.filter((t) => t.modality === "text").map((t) => t.id) ?? [];
  return (
    <div className="space-y-6">
      <PageHeader
        crumbs={[{ label: "Tokenizers" }]}
        title="Tokenizers"
        description={"How text, images, audio and video are cut into the pieces the model reads. Fewer tokens per word is cheaper to train on."}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => setComparing(true)}>
            <BarChart3 /> Compare efficiency
          </Button>
          <Button onClick={() => setTraining(true)}>
            <Plus /> New tokenizer
          </Button>
        </div>
      </PageHeader>
      {list.error && <p className="text-sm text-destructive">{list.error.message}</p>}
      {!!list.data?.length && <SelectionBar sel={sel} what="tokenizers" warn="Their files stay on disk." remove={(id) => del.mutateAsync({ id })} />}
      {!!list.data?.length && (
        <Table>
          <TableHeader>
            <TableRow>
              <SelectHead sel={sel} />
              <TableHead>Tokenizer</TableHead>
              <TableHead>Modality</TableHead>
              <TableHead className="text-right">Vocab</TableHead>
              <TableHead className="w-full">Origin</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.data.map((t) => (
              <TableRow key={t.id}>
                <SelectCell sel={sel} id={t.id} disabled={!free(t)} />
                <TableCell className="font-mono font-medium whitespace-nowrap">{t.id}</TableCell>
                <TableCell className="text-muted-foreground">{t.modality}</TableCell>
                <TableCell className="text-right tabular-nums">{t.vocabSize.toLocaleString()}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-1">
                    <Badge variant={t.custom ? "default" : "secondary"}>{t.custom ? "trained" : "built-in"}</Badge>
                    {t.usedBy.map((m) => (
                      <Badge key={m} variant="outline">
                        used by {m}
                      </Badge>
                    ))}
                  </div>
                </TableCell>
                <TableCell className="w-px">
                  <RowActions>
                    {t.modality === "text" && (
                      <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setTrying(t)}>
                        <Play /> Try
                      </Button>
                    )}
                    {t.custom && !t.imported && t.id.startsWith("bpe/") && (
                      <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setExporting({ kind: "tokenizer", name: t.id })}>
                        <Upload /> Export
                      </Button>
                    )}
                    {t.custom && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-destructive hover:bg-destructive/15"
                        disabled={del.isPending || t.usedBy.length > 0}
                        title={t.usedBy.length ? "In use by a mixture" : undefined}
                        onClick={async () => (await confirmAsk(`Remove ${t.id}? Its files stay on disk.`)) && del.mutate({ id: t.id })}
                      >
                        <Trash2 /> Delete
                      </Button>
                    )}
                  </RowActions>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <Err m={del} />
      <TryDialog tok={trying} ids={textIds} onClose={() => setTrying(null)} />
      <ExportDialog target={exporting} onClose={() => setExporting(null)} />
      <TrainDialog open={training} onClose={() => setTraining(false)} />
      <EfficiencyDialog open={comparing} ids={textIds} onClose={() => setComparing(false)} />
    </div>
  );
}
