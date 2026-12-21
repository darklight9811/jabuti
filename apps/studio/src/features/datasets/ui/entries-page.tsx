import { RowActions } from "@/shared/components/row-actions";
import { PageHeader } from "@/features/shell/ui/page-header";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { SelectCell, SelectHead, SelectionBar, useSelection } from "@/shared/components/selection";
import { removeSource } from "@/features/datasets/app/sources";
import { useDatasets } from "@/features/datasets/io/hooks";
import { datasetSize, exportable } from "@/features/datasets/helpers/format";
import { ConfigButton } from "@/features/datasets/ui/source-config";
import { ExportButton } from "@/features/hub/ui/export-dialog";
import { HfMark } from "@/features/datasets/ui/hf-mark";

/** All datasets with their headline numbers; folder datasets open their entries. */
export function EntriesPage() {
  const { data, error } = useDatasets();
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
        <div className="rounded-lg border border-dashed py-10 text-center text-muted-foreground">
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
              <TableHead>Licence</TableHead>
              <TableHead className="hidden w-full lg:table-cell">Origin</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.map((d) => (
              <TableRow key={d.id}>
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
                <TableCell className="whitespace-nowrap">{d.license ?? <span className="text-[#e6b35a]">none</span>}</TableCell>
                <TableCell className="hidden max-w-0 truncate text-muted-foreground lg:table-cell">{d.origin ?? "–"}</TableCell>
                <TableCell className="w-px">
                  <RowActions>
                    <ConfigButton id={d.id} />
                    {exportable(d) && <ExportButton small target={{ kind: "dataset", name: d.id }} />}
                    {d.entries !== null && (
                      <Button asChild size="sm" variant="ghost" className="h-7 px-2">
                        <Link to="/entries/$id" params={{ id: d.id }}>
                          <ArrowUpRight /> Open
                        </Link>
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-destructive hover:bg-destructive/15"
                      onClick={() => confirm(`Remove source ${d.id}? Its files stay on disk.`) && removeSource(d.id)}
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
