import { confirmAsk, promptAsk } from "@/shared/components/dialogs";
import { RowActions } from "@/shared/components/row-actions";
import { ExportDialog } from "@/features/hub/ui/export-dialog";
import type { HubTarget } from "@/features/hub/io/query";
import { Sharing } from "@/features/sharing/ui/sharing";
import { ImportBase } from "@/features/models/ui/import-base";
import { ImportAdapter } from "@/features/models/ui/import-adapter";
import { Namer } from "@/features/models/ui/rename-dialog";
import { useNavigate } from "@tanstack/react-router";
import { Download, FolderInput, MessageSquare, MoreHorizontal, Pencil, Share2, Shrink, Trash2, Merge, Upload } from "lucide-react";
import { useState, type ReactNode } from "react";
import { CopyButton } from "@/shared/components/copy-button";
import { PageHeader } from "@/features/shell/ui/page-header";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/dropdown-menu";
import { SelectCell, SelectHead, SelectionBar, useSelection } from "@/shared/components/selection";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { api } from "@/shared/lib/api";
import { download } from "@/shared/lib/api";
import { Err } from "@/shared/components/bits";
import { mb } from "@/shared/lib/format";
import { Model, Models } from "@/features/models/domain/schemas";
import { useModels, useDeleteModel, useRenameModel } from "@/features/models/io/hooks";
import { quantize } from "@/features/models/io/query";
import { count, deleteWarning, modelRef } from "@/features/models/helpers/format";
import { chatWith } from "@/features/models/app/chat-with";
import { usePublish } from "@/features/sharing/io/hooks";

/** Everything you can generate from: finished runs, base models and adapters, plus importing, shrinking, merging and sharing them. */
export function ModelsPage() {
  const models = useModels();
  const nav = useNavigate();
  const [dlg, setDlg] = useState<"base" | "adapter" | null>(null),
    [namer, setNamer] = useState<{ kind: "quantize" | "merge"; m: Model } | null>(null),
    [notice, setNotice] = useState<ReactNode>(null);
  const del = useDeleteModel(),
    ren = useRenameModel();
  const rename = async (m: Model) => {
    const to = (await promptAsk(`Rename ${m.name} (letters, digits, . _ -)`, m.name))?.trim();
    if (to && to !== m.name) ren.mutate({ kind: m.kind, name: m.name, to });
  };
  const share = usePublish();
  const [exporting, setExporting] = useState<HubTarget | null>(null);
  const list = models.data ?? [],
    total = list.reduce((n, m) => n + m.bytes, 0),
    of = (k: Model["kind"]) => list.filter((m) => m.kind === k).length;
  const chat = (m: Model) => {
    chatWith(m);
    void nav({ to: "/chat" });
  };
  const sel = useSelection(list.map(modelRef));
  const remove = async (m: Model) => (await confirmAsk(deleteWarning(m))) && del.mutate({ m });
  const publish = (m: Model) =>
    share.mutate(
      { kind: m.kind, name: m.name },
      {
        onSuccess: (r) =>
          setNotice(
            <>
              Shared <b>{m.name}</b>. Peers fetch it with this reference: <span className="font-mono text-xs">{r.ref.slice(0, 16)}…</span> <CopyButton text={r.ref} label="Copy reference" />
            </>,
          ),
      },
    );
  return (
    <div className="space-y-6">
      <PageHeader
        crumbs={[{ label: "Models" }]}
        title="Models"
        description="Everything you can chat with or generate from: finished training runs, base models and adapters. Import, shrink, merge and share them here."
      >
        <Button variant="outline" onClick={() => setDlg("adapter")}>
          <FolderInput /> Import adapter
        </Button>
        <Button onClick={() => setDlg("base")}>
          <FolderInput /> Import base model
        </Button>
      </PageHeader>
      <Tabs defaultValue="models">
        <TabsList>
          <TabsTrigger value="models">Models ({list.length})</TabsTrigger>
          <TabsTrigger value="sharing">Sharing</TabsTrigger>
        </TabsList>
        <TabsContent value="models" className="grid gap-4">
          <section className="grid grid-cols-2 gap-x-8 gap-y-4 md:grid-cols-4">
            {(
              [
                ["Trained runs", String(of("run"))],
                ["Base models", String(of("base"))],
                ["Adapters", String(of("adapter"))],
                ["On disk", mb(total)],
              ] as [string, string][]
            ).map(([t, v]) => (
              <Card key={t}>
                <CardHeader className="pb-1">
                  <CardDescription className="text-xs tracking-wide uppercase">{t}</CardDescription>
                  <CardTitle className="text-2xl font-bold tabular-nums">{v}</CardTitle>
                </CardHeader>
              </Card>
            ))}
          </section>
          {notice && <p className="text-sm text-primary">{notice}</p>}
          {models.error && <p className="text-sm text-destructive">{models.error.message}</p>}
          <Err m={del} />
          <Err m={share} />
          <Err m={ren} />
          {models.isSuccess && !list.length && <div className="py-10 text-center text-muted-foreground">No models yet. Train one on the Training page, or import a GPT-2 style base model.</div>}
          {!!list.length && (
            <SelectionBar
              sel={sel}
              what="models"
              warn="Their files are removed; adapters made on a deleted base model stop working."
              remove={(k) => del.mutateAsync({ m: list.find((m) => modelRef(m) === k)! })}
            />
          )}
          {!!list.length && (
            <Table>
              <TableHeader>
                <TableRow>
                  <SelectHead sel={sel} />
                  <TableHead className="w-full">Model</TableHead>
                  <TableHead>Kind</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">Parameters</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">Size</TableHead>
                  <TableHead className="hidden lg:table-cell">Created</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.map((m) => (
                  <TableRow
                    key={modelRef(m)}
                    className="cursor-pointer"
                    onClick={(e) =>
                      !(e.target as HTMLElement).closest("button, a, input, [role=dialog], [role=menu]") && void nav({ to: "/models/$kind/$name", params: { kind: m.kind, name: m.name } })
                    }
                  >
                    <SelectCell sel={sel} id={modelRef(m)} />
                    <TableCell>
                      <div className="font-medium">{m.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {[m.quantized && "int8", m.base && `on ${m.base.replace("base:", "")}`, m.usedBy.length && `${m.usedBy.length} adapter${m.usedBy.length > 1 ? "s" : ""}`]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={m.kind === "base" ? "secondary" : "outline"} className={m.kind === "adapter" ? "text-primary" : ""}>
                        {m.kind}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden text-right tabular-nums sm:table-cell">{count(m.params)}</TableCell>
                    <TableCell className="hidden text-right whitespace-nowrap tabular-nums sm:table-cell">{mb(m.bytes)}</TableCell>
                    <TableCell className="hidden whitespace-nowrap text-muted-foreground lg:table-cell">{new Date(m.at).toLocaleDateString()}</TableCell>
                    <TableCell className="w-px">
                      <RowActions>
                        <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => chat(m)}>
                          <MessageSquare /> Chat
                        </Button>
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-destructive hover:bg-destructive/15" disabled={del.isPending} onClick={() => remove(m)}>
                          <Trash2 /> Delete
                        </Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button size="sm" variant="ghost" className="h-7 px-2" aria-label={`More actions for ${m.name}`}>
                              <MoreHorizontal />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent>
                            <DropdownMenuItem onSelect={() => rename(m)}>
                              <Pencil /> Rename…
                            </DropdownMenuItem>
                            {m.kind !== "adapter" && (
                              <DropdownMenuItem onSelect={() => setNamer({ kind: "quantize", m })}>
                                <Shrink /> Shrink to int8…
                              </DropdownMenuItem>
                            )}
                            {m.kind === "adapter" && (
                              <DropdownMenuItem onSelect={() => setNamer({ kind: "merge", m })}>
                                <Merge /> Merge into a base model…
                              </DropdownMenuItem>
                            )}
                            {m.kind !== "run" && (
                              <DropdownMenuItem onSelect={() => publish(m)}>
                                <Share2 /> Share with peers
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem
                              onSelect={() => void download(`model/download?kind=${m.kind}&name=${encodeURIComponent(m.name)}`, `${m.name}${m.kind === "adapter" ? ".adapter" : ".ckpt"}`)}
                            >
                              <Download /> Export file
                            </DropdownMenuItem>
                            {!(m.kind === "base" && m.origin?.startsWith("imported")) && (
                              <DropdownMenuItem onSelect={() => setExporting({ kind: m.kind, name: m.name })}>
                                <Upload /> Export to Hugging Face…
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem className="text-destructive" onSelect={() => remove(m)}>
                              <Trash2 /> Delete
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </RowActions>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </TabsContent>
        <TabsContent value="sharing">
          <Sharing />
        </TabsContent>
      </Tabs>
      <ImportBase open={dlg === "base"} onClose={() => setDlg(null)} />
      <ImportAdapter open={dlg === "adapter"} onClose={() => setDlg(null)} />
      <Namer target={namer} onClose={() => setNamer(null)} />
      <ExportDialog target={exporting} onClose={() => setExporting(null)} />
    </div>
  );
}
