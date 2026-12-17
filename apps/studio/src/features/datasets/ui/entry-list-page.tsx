import { PageHeader } from "@/features/shell/ui/page-header";
import { Link } from "@tanstack/react-router";
import { Download, Eye, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/dropdown-menu";
import { Input } from "@/shared/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { Textarea } from "@/shared/ui/textarea";
import { Err } from "@/shared/components/bits";
import { useEntries, useEntryText, useCreateEntry, useDeleteEntry } from "@/features/datasets/io/hooks";
import { entrySize } from "@/features/datasets/helpers/format";
import { ConfigButton } from "@/features/datasets/ui/source-config";
import { Entry } from "@/features/workspace/domain/schemas";

/** The entries (files) of one folder source as a table: create another one, view one in a dialog, delete one. */
export function EntryListPage({ id }: { id: string }) {
  const list = useEntries(id);
  const [viewing, setViewing] = useState<string | null>(null), [creating, setCreating] = useState(false), [name, setName] = useState(""), [text, setText] = useState("");
  const view = useEntryText(id, viewing);
  const create = useCreateEntry(id), del = useDeleteEntry(id);
  const close = () => { setCreating(false); setName(""); setText(""); create.reset(); };
  const n = list.data?.length;
  return (
    <div className="space-y-6">
      <PageHeader crumbs={[{ label: "Entries", to: "/entries" }, { label: id }]} title={id} description="Each entry is one file and one training sample.">{n !== undefined && <Badge>{n} {n === 1 ? "entry" : "entries"} · {entrySize(list.data!.reduce((t, e) => t + e.bytes, 0))}</Badge>}<ConfigButton id={id} /><Button onClick={() => setCreating(true)}><Plus /> New entry</Button><Button asChild variant="outline"><Link to="/datasets"><Download /> Import</Link></Button></PageHeader>
      {list.error && <p className="text-sm text-destructive">{list.error.message}</p>}
      {n === 0 && (
        <div className="rounded-lg border border-dashed py-10 text-center text-muted-foreground">
          No entries yet.<div className="mt-3"><Button onClick={() => setCreating(true)}>Create the first one</Button></div>
        </div>
      )}
      {!!n && (
        <Table>
          <TableHeader><TableRow><TableHead>Entry</TableHead><TableHead className="w-full">Preview</TableHead><TableHead className="text-right">Size</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>
            {list.data!.map((e) => (
              <TableRow key={e.name}>
                <TableCell className="font-mono text-[13px] whitespace-nowrap">{e.name}</TableCell>
                <TableCell className="max-w-0 truncate text-muted-foreground">{e.preview || "(empty)"}</TableCell>
                <TableCell className="text-right whitespace-nowrap text-muted-foreground">{entrySize(e.bytes)}</TableCell>
                <TableCell className="w-px text-right">
                  <div className="hidden items-center justify-end gap-1 md:flex">
                    <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setViewing(e.name)}><Eye /> View</Button>
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-destructive hover:bg-destructive/15" disabled={del.isPending} onClick={() => confirm(`Delete ${e.name}?`) && del.mutate({ name: e.name })}><Trash2 /> Delete</Button>
                  </div>
                  <div className="md:hidden">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="size-7" aria-label={`Actions for ${e.name}`}><MoreHorizontal /></Button></DropdownMenuTrigger>
                      <DropdownMenuContent>
                        <DropdownMenuItem onSelect={() => setViewing(e.name)}><Eye /> View</DropdownMenuItem>
                        <DropdownMenuItem className="text-destructive focus:text-destructive" disabled={del.isPending} onSelect={() => confirm(`Delete ${e.name}?`) && del.mutate({ name: e.name })}><Trash2 /> Delete</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <Err m={del} />
      <Dialog open={viewing !== null} onOpenChange={(o) => !o && setViewing(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle className="font-mono">{viewing}</DialogTitle></DialogHeader>
          {view.error ? <p className="text-destructive">{view.error.message}</p> : <pre className="max-h-[60vh] overflow-auto">{view.data?.text ?? "loading…"}</pre>}
        </DialogContent>
      </Dialog>
      <Dialog open={creating} onOpenChange={(o) => !o && close()}>
        <DialogContent>
          <DialogHeader><DialogTitle>New entry</DialogTitle></DialogHeader>
          <Input placeholder="file name (optional, e.g. nota.txt)" value={name} onChange={(e) => setName(e.target.value)} />
          <Textarea rows={10} placeholder="Entry text" value={text} onChange={(e) => setText(e.target.value)} />
          <DialogFooter className="items-center"><Err m={create} />
            <Button variant="ghost" onClick={close}>Cancel</Button>
            <Button disabled={!text.trim() || create.isPending} onClick={() => create.mutate({ source: id, name: name.trim() || undefined, text }, { onSuccess: close })}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
