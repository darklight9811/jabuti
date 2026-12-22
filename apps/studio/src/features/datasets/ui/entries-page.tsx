import { confirmAsk } from "@/shared/components/dialogs";
import { RowActions } from "@/shared/components/row-actions";
import { PageHeader } from "@/features/shell/ui/page-header";
import { Link, useNavigate } from "@tanstack/react-router";
import { Plus, Trash2 } from "lucide-react";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { SelectCell, SelectHead, SelectionBar, useSelection } from "@/shared/components/selection";
import { removeSource } from "@/features/datasets/app/sources";
import { useDatasets } from "@/features/datasets/io/hooks";
import { datasetSize, exportable } from "@/features/datasets/helpers/format";
import { ExportButton } from "@/features/hub/ui/export-dialog";
import { ScoreCell } from "@/features/datasets/ui/score";
import { HfMark } from "@/features/datasets/ui/hf-mark";

/** All datasets with their headline numbers; folder datasets open their entries. */
export function EntriesPage() {
  const { data, error } = useDatasets(),
    go = useNavigate();
  const sel = useSelection((data ?? []).map((d) => d.id));
  const totalEntries = data?.reduce((n, d) => n + (d.entries ?? 0), 0) ?? 0,
    totalBytes = data?.reduce((n, d) => n + (d.bytes ?? 0), 0) ?? 0;
  return (
    <div className="space-y-6">
      <PageHeader
        crumbs={[{ label: "Entries" }]}
        title="Datasets"
        description={<>{data ? `${data.length} datasets · ${totalEntries.toLocaleString()} entries · ${datasetSize(totalBytes)}` : "Browse, add and delete the entries of a dataset."}</>}
      >
        <Button asChild>
          <Link to="/datasets">
            <Plus /> Import
          </Link>
        </Button>
      </PageHeader>
      {error && <p className="text-sm text-destructive">{error.message}</p>}
      {data?.length === 0 && (
        <div className="py-10 text-center text-muted-foreground">
          No datasets yet.{" "}
          <Link to="/datasets" className="underline">
            Import one
          </Link>
          .
        </div>
      )}
      {!!data?.length && <SelectionBar sel={sel} what="datasets" warn="They leave the workspace and its mixtures; files on disk stay." remove={(id) => removeSource(id).when("settled")} />}
      {!!data?.length && (
        <Table>
          <TableHeader>
            <TableRow>
              <SelectHead sel={sel} />
              <TableHead>Dataset</TableHead>
              <TableHead>Type</TableHead>
              <TableHead className="text-right">Entries</TableHead>
              <TableHead className="text-right">Size</TableHead>
              <TableHead className="text-right">Quality</TableHead>
              <TableHead>Licence</TableHead>
              <TableHead className="hidden w-full lg:table-cell">Origin</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.map((d) => (
              <TableRow
                key={d.id}
                className="cursor-pointer"
                onClick={(e) => !(e.target as HTMLElement).closest("button, a, input, [role=dialog]") && void go({ to: "/entries/$id", params: { id: d.id } })}
              >
                <SelectCell sel={sel} id={d.id} />
                <TableCell className="font-mono font-medium whitespace-nowrap">
                  {d.id}
                  {d.dedup && (
                    <Badge variant="outline" className="ml-2">
                      dedup
                    </Badge>
                  )}
                  <HfMark kind={d.kind} origin={d.origin} />
                </TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">
                  {d.modality} {d.kind}
                </TableCell>
                <TableCell className="text-right tabular-nums">{d.entries ?? "–"}</TableCell>
                <TableCell className="text-right whitespace-nowrap text-muted-foreground tabular-nums">{d.bytes == null ? "–" : datasetSize(d.bytes)}</TableCell>
                <TableCell className="text-right">
                  <ScoreCell d={d} />
                </TableCell>
                <TableCell className="whitespace-nowrap">{d.license ?? <span className="text-[#e6b35a]">none</span>}</TableCell>
                <TableCell className="hidden max-w-0 truncate text-muted-foreground lg:table-cell">{d.origin ?? "–"}</TableCell>
                <TableCell className="w-px">
                  <RowActions>
                    {exportable(d) && <ExportButton small target={{ kind: "dataset", name: d.id }} />}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-destructive hover:bg-destructive/15"
                      onClick={async () => (await confirmAsk(`Remove source ${d.id}? Its files stay on disk.`)) && removeSource(d.id)}
                    >
                      <Trash2 /> Delete
                    </Button>
                  </RowActions>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
