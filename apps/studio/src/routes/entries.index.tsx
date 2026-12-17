import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/page-header";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type } from "arktype";
import { Plus } from "lucide-react";
import { ConfigButton } from "@/components/sources-config";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "../lib/api";
import { mb } from "../lib/ui";

export const Route = createFileRoute("/entries/")({ component: EntrySources });

const Datasets = type({ id: "string", kind: "string", modality: "string", license: "string | null", origin: "string | null", dedup: "boolean", entries: "number | null", bytes: "number | null" }).array();
const size = (n: number) => (n < 1024 ? `${n} B` : mb(n));

/** All datasets with their headline numbers; folder datasets open their entries. */
function EntrySources() {
  const { data, error } = useQuery({ queryKey: ["datasets"], queryFn: () => api(Datasets, "GET", "datasets"), refetchOnMount: "always" });
  const totalEntries = data?.reduce((n, d) => n + (d.entries ?? 0), 0) ?? 0, totalBytes = data?.reduce((n, d) => n + (d.bytes ?? 0), 0) ?? 0;
  return (
    <div className="space-y-6">
      <PageHeader crumbs={[{ label: "Entries" }]} title="Datasets" description={<>{data ? `${data.length} datasets · ${totalEntries.toLocaleString()} entries · ${size(totalBytes)}` : "Browse, add and delete the entries of a dataset."}</>}>
        <Button asChild><Link to="/datasets"><Plus /> Import</Link></Button>
      </PageHeader>
      {error && <p className="text-sm text-destructive">{error.message}</p>}
      {data?.length === 0 && <div className="rounded-lg border border-dashed py-10 text-center text-muted-foreground">No datasets yet. <Link to="/datasets" className="underline">Import one</Link>.</div>}
      {!!data?.length && (
        <Table>
          <TableHeader><TableRow><TableHead>Dataset</TableHead><TableHead>Type</TableHead><TableHead className="text-right">Entries</TableHead><TableHead className="text-right">Size</TableHead><TableHead>Licence</TableHead><TableHead className="hidden w-full lg:table-cell">Origin</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>{data.map((d) => (
            <TableRow key={d.id}>
              <TableCell className="font-mono font-medium whitespace-nowrap">{d.id}{d.dedup && <Badge variant="outline" className="ml-2">dedup</Badge>}</TableCell>
              <TableCell className="whitespace-nowrap text-muted-foreground">{d.modality} {d.kind}</TableCell>
              <TableCell className="text-right tabular-nums">{d.entries ?? "–"}</TableCell>
              <TableCell className="text-right whitespace-nowrap text-muted-foreground tabular-nums">{d.bytes == null ? "–" : size(d.bytes)}</TableCell>
              <TableCell className="whitespace-nowrap">{d.license ?? <span className="text-[#e6b35a]">none</span>}</TableCell>
              <TableCell className="hidden max-w-0 truncate text-muted-foreground lg:table-cell">{d.origin ?? "–"}</TableCell>
              <TableCell className="w-px"><div className="flex items-center justify-end gap-1"><ConfigButton id={d.id} />{d.entries !== null && <Button asChild size="sm" variant="ghost" className="h-7 px-2"><Link to="/entries/$id" params={{ id: d.id }}>Open</Link></Button>}</div></TableCell>
            </TableRow>
          ))}</TableBody>
        </Table>
      )}
    </div>
  );
}
