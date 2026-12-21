import { RowActions } from "@/shared/components/row-actions";
import { PageHeader } from "@/features/shell/ui/page-header";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Download, Eye, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { useDeferredValue, useEffect, useState } from "react";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/dropdown-menu";
import { Input } from "@/shared/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { Textarea } from "@/shared/ui/textarea";
import { Err } from "@/shared/components/bits";
import { ENTRIES_PAGE } from "@/features/datasets/io/query";
import { SelectCell, SelectHead, SelectionBar, useSelection } from "@/shared/components/selection";
import { useDatasets, useEntries, useEntryText, useCreateEntry, useDeleteEntry } from "@/features/datasets/io/hooks";
import { entrySize, exportable } from "@/features/datasets/helpers/format";
import { ConfigButton } from "@/features/datasets/ui/source-config";
import { ExportButton } from "@/features/hub/ui/export-dialog";
import { Entry } from "@/features/workspace/domain/schemas";

/** The entries (files) of one folder source as a table: create another one, view one in a dialog, delete one. */
export function EntryListPage({ id }: { id: string }) {
  const [page, setPage] = useState(0),
    [search, setSearch] = useState(""),
    q = useDeferredValue(search);
  const list = useEntries(id, page, q);
  useEffect(() => setPage(0), [q]); // a new search starts at the first page
  const [viewing, setViewing] = useState<string | null>(null),
    [creating, setCreating] = useState(false),
    [name, setName] = useState(""),
    [text, setText] = useState("");
  const view = useEntryText(id, viewing);
  const dataset = useDatasets().data?.find((d) => d.id === id);
  const create = useCreateEntry(id),
    del = useDeleteEntry(id);
  const close = () => {
    setCreating(false);
    setName("");
    setText("");
    create.reset();
  };
  const sel = useSelection((list.data?.items ?? []).map((e) => e.name));
  const n = list.data?.total,
    pages = Math.max(1, Math.ceil((n ?? 0) / ENTRIES_PAGE));
  useEffect(() => {
    if (n !== undefined && page >= pages) setPage(pages - 1);
  }, [n, page, pages]); // the last page emptied by deletes
  return (
    <div className="space-y-6">
      <PageHeader crumbs={[{ label: "Entries", to: "/entries" }, { label: id }]} title={id} description="Each entry is one file and one training sample.">
        {n !== undefined && (
          <Badge>
            {n} {n === 1 ? "entry" : "entries"} · {entrySize(list.data!.bytes)}
          </Badge>
        )}
        <ConfigButton id={id} />
        {exportable(dataset) && <ExportButton target={{ kind: "dataset", name: id }} />}
        <Button onClick={() => setCreating(true)}>
          <Plus /> New entry
        </Button>
        <Button asChild variant="outline">
          <Link to="/datasets">
            <Download /> Import
          </Link>
        </Button>
      </PageHeader>
      {list.error && <p className="text-sm text-destructive">{list.error.message}</p>}
      {n === 0 && (
        <div className="rounded-lg border border-dashed py-10 text-center text-muted-foreground">
          No entries yet.
          <div className="mt-3">
            <Button onClick={() => setCreating(true)}>Create the first one</Button>
          </div>
        </div>
      )}
      {!!n && <SelectionBar sel={sel} what="entries" remove={(name) => del.mutateAsync({ name })} />}
      {!!n && (
        <Table>
          <TableHeader>
            <TableRow>
              <SelectHead sel={sel} />
              <TableHead>Entry</TableHead>
              <TableHead className="w-full">Preview</TableHead>
              <TableHead className="text-right">Size</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.data!.items.map((e) => (
              <TableRow key={e.name}>
                <SelectCell sel={sel} id={e.name} />
                <TableCell className="font-mono text-[13px] whitespace-nowrap">{e.name}</TableCell>
                <TableCell className="max-w-0 truncate text-muted-foreground">{e.preview || "(empty)"}</TableCell>
                <TableCell className="text-right whitespace-nowrap text-muted-foreground">{entrySize(e.bytes)}</TableCell>
                <TableCell className="w-px text-right">
                  <div className="hidden md:block">
                    <RowActions>
                      <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setViewing(e.name)}>
                        <Eye /> View
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-destructive hover:bg-destructive/15"
                        disabled={del.isPending}
                        onClick={() => confirm(`Delete ${e.name}?`) && del.mutate({ name: e.name })}
                      >
                        <Trash2 /> Delete
                      </Button>
                    </RowActions>
                  </div>
                  <div className="md:hidden">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="icon" variant="ghost" className="size-7" aria-label={`Actions for ${e.name}`}>
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent>
                        <DropdownMenuItem onSelect={() => setViewing(e.name)}>
                          <Eye /> View
                        </DropdownMenuItem>
                        <DropdownMenuItem className="text-destructive focus:text-destructive" disabled={del.isPending} onSelect={() => confirm(`Delete ${e.name}?`) && del.mutate({ name: e.name })}>
                          <Trash2 /> Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {(n ?? 0) > 0 || search ? (
        <div className="flex items-center gap-3">
          <Input className="max-w-64" placeholder="Search by file name" value={search} onChange={(e) => setSearch(e.target.value)} />
          <span className="ml-auto text-sm text-muted-foreground tabular-nums">
            {n ? `${page * ENTRIES_PAGE + 1}–${Math.min(n, (page + 1) * ENTRIES_PAGE)} of ${n.toLocaleString()}` : "no matches"}
          </span>
          <Button size="icon" variant="outline" aria-label="Previous page" disabled={page === 0} onClick={() => setPage(page - 1)}>
            <ChevronLeft />
          </Button>
          <Button size="icon" variant="outline" aria-label="Next page" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
            <ChevronRight />
          </Button>
        </div>
      ) : null}
      <Err m={del} />
      <Dialog open={viewing !== null} onOpenChange={(o) => !o && setViewing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-mono">{viewing}</DialogTitle>
          </DialogHeader>
          {view.error ? <p className="text-destructive">{view.error.message}</p> : <pre className="max-h-[60vh] overflow-auto">{view.data?.text ?? "loading…"}</pre>}
        </DialogContent>
      </Dialog>
      <Dialog open={creating} onOpenChange={(o) => !o && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New entry</DialogTitle>
          </DialogHeader>
          <Input placeholder="file name (optional, e.g. nota.txt)" value={name} onChange={(e) => setName(e.target.value)} />
          <Textarea rows={10} placeholder="Entry text" value={text} onChange={(e) => setText(e.target.value)} />
          <DialogFooter className="items-center">
            <Err m={create} />
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button disabled={!text.trim() || create.isPending} onClick={() => create.mutate({ source: id, name: name.trim() || undefined, text }, { onSuccess: close })}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
