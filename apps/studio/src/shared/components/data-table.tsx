import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { useMemo } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";

const features = tableFeatures({});
const helper = createColumnHelper<typeof features, Record<string, unknown>>();

/** Read-only table: columns are `[key, header]` pairs over plain rows. */
export function DataTable({ rows, cols }: { rows: Record<string, unknown>[]; cols: [string, string][] }) {
  const columns = useMemo(
    () =>
      helper.columns(
        cols.map(([k, h]) =>
          helper.accessor(k, {
            header: h,
            cell: (c) => {
              const v = c.getValue();
              return v == null ? "-" : typeof v === "number" ? +v.toFixed(3) : String(v);
            },
          }),
        ),
      ),
    [cols],
  );
  const table = useTable({ features, columns, data: rows });
  return (
    <Table>
      <TableHeader>
        {table.getHeaderGroups().map((g) => (
          <TableRow key={g.id}>
            {g.headers.map((h) => (
              <TableHead key={h.id}>{h.isPlaceholder ? null : <table.FlexRender header={h} />}</TableHead>
            ))}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {table.getRowModel().rows.map((r) => (
          <TableRow key={r.id}>
            {r.getAllCells().map((c) => (
              <TableCell key={c.id}>
                <table.FlexRender cell={c} />
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
