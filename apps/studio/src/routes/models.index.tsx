import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { type } from "arktype";
import { Download, Eye, FolderInput, MessageSquare, MoreHorizontal, Share2, Shrink, Trash2, Merge } from "lucide-react";
import { useState, type ReactNode } from "react";
import { CopyButton } from "@/components/copy-button";
import { Sharing } from "@/components/model-sharing";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "../lib/api";
import { loadSettings, saveSettings } from "../lib/chat-logic";
import { Any } from "../lib/schemas";
import { getServerUrl } from "../lib/server-url";
import { Err, mb, useAct, useFields } from "../lib/ui";

export const Route = createFileRoute("/models/")({ component: Models });

const Model = type({
  name: "string", kind: "'run' | 'base' | 'adapter'", bytes: "number", at: "number", step: "number", tokenizer: "string | null", quantized: "boolean",
  params: "number | null", cfg: type({ vocab: "number", ctx: "number", dim: "number", heads: "number", layers: "number" }).or("null"),
  rank: "number | null", base: "string | null", origin: "string | null", usedBy: "string[]",
});
type M = typeof Model.infer;
const Imported = type({ cfg: { ctx: "number" }, params: "number", tokenizer: "string | null", arch: "string" });
const Quant = type({ from: "number", to: "number" });
const Ref = type({ ref: "string" });
const R = [["models"], ["state"], ["runs"], ["chunks"]];
const KINDS = { run: "trained run", base: "base model", adapter: "adapter" } as const;
const count = (n: number | null) => (n == null ? "–" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(0)}K` : String(n));
const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <div className="grid gap-1.5"><Label>{label}</Label>{children}{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>;

/** Everything you can generate from: finished runs, base models and adapters, plus importing, shrinking, merging and sharing them. */
function Models() {
  const models = useQuery({ queryKey: ["models"], queryFn: () => api(type(Model.array()), "GET", "models"), refetchOnMount: "always" });
  const nav = useNavigate();
  const [dlg, setDlg] = useState<"base" | "adapter" | null>(null), [viewing, setViewing] = useState<M | null>(null), [namer, setNamer] = useState<{ kind: "quantize" | "merge"; m: M } | null>(null), [notice, setNotice] = useState<ReactNode>(null);
  const del = useAct(Any, "DELETE", (b: { m: M }) => (b.m.kind === "base" ? `base?name=${encodeURIComponent(b.m.name)}` : `run?kind=${b.m.kind}&name=${encodeURIComponent(b.m.name)}`), R);
  const share = useAct(Ref, "POST", "chunks/publish", R);
  const list = models.data ?? [], total = list.reduce((n, m) => n + m.bytes, 0), of = (k: M["kind"]) => list.filter((m) => m.kind === k).length;
  const chat = (m: M) => { saveSettings({ ...loadSettings(), model: `${m.kind}:${m.name}` }); void nav({ to: "/chat" }); };
  const remove = (m: M) => confirm(m.kind === "base" && m.usedBy.length ? `Delete base model "${m.name}"? Adapters made on it (${m.usedBy.join(", ")}) will stop working.` : `Delete ${KINDS[m.kind]} "${m.name}"? Its file is removed.`) && del.mutate({ m });
  const publish = (m: M) => share.mutate({ kind: m.kind, name: m.name }, { onSuccess: (r) => setNotice(<>Shared <b>{m.name}</b>. Peers fetch it with this reference: <span className="font-mono text-xs">{r.ref.slice(0, 16)}…</span> <CopyButton text={r.ref} label="Copy reference" /></>) });
  return (
    <div className="space-y-6">
      <PageHeader crumbs={[{ label: "Models" }]} title="Models" description="Everything you can chat with or generate from: finished training runs, base models and adapters. Import, shrink, merge and share them here.">
        <Button variant="outline" onClick={() => setDlg("adapter")}><FolderInput /> Import adapter</Button>
        <Button onClick={() => setDlg("base")}><FolderInput /> Import base model</Button>
      </PageHeader>
      <Tabs defaultValue="models">
        <TabsList><TabsTrigger value="models">Models ({list.length})</TabsTrigger><TabsTrigger value="sharing">Sharing</TabsTrigger></TabsList>
        <TabsContent value="models" className="grid gap-4">
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {([["Trained runs", String(of("run"))], ["Base models", String(of("base"))], ["Adapters", String(of("adapter"))], ["On disk", mb(total)]] as [string, string][]).map(([t, v]) => (
              <Card key={t}><CardHeader className="pb-1"><CardDescription className="text-xs tracking-wide uppercase">{t}</CardDescription><CardTitle className="text-3xl font-bold tabular-nums">{v}</CardTitle></CardHeader></Card>
            ))}
          </section>
          {notice && <p className="text-sm text-primary">{notice}</p>}
          {models.error && <p className="text-sm text-destructive">{models.error.message}</p>}
          <Err m={del} /><Err m={share} />
          {models.isSuccess && !list.length && <div className="rounded-lg border border-dashed py-10 text-center text-muted-foreground">No models yet. Train one on the Training page, or import a GPT-2 style base model.</div>}
          {!!list.length && (
            <Table>
              <TableHeader><TableRow><TableHead className="w-full">Model</TableHead><TableHead>Kind</TableHead><TableHead className="hidden text-right sm:table-cell">Parameters</TableHead><TableHead className="hidden text-right sm:table-cell">Size</TableHead><TableHead className="hidden lg:table-cell">Created</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>{list.map((m) => (
                <TableRow key={`${m.kind}:${m.name}`}>
                  <TableCell><div className="font-medium">{m.name}</div><div className="text-xs text-muted-foreground">{[m.quantized && "int8", m.base && `on ${m.base.replace("base:", "")}`, m.usedBy.length && `${m.usedBy.length} adapter${m.usedBy.length > 1 ? "s" : ""}`].filter(Boolean).join(" · ")}</div></TableCell>
                  <TableCell><Badge variant={m.kind === "base" ? "secondary" : "outline"} className={m.kind === "adapter" ? "text-primary" : ""}>{m.kind}</Badge></TableCell>
                  <TableCell className="hidden text-right tabular-nums sm:table-cell">{count(m.params)}</TableCell>
                  <TableCell className="hidden text-right whitespace-nowrap tabular-nums sm:table-cell">{mb(m.bytes)}</TableCell>
                  <TableCell className="hidden whitespace-nowrap text-muted-foreground lg:table-cell">{new Date(m.at).toLocaleDateString()}</TableCell>
                  <TableCell className="w-px"><div className="flex items-center justify-end gap-1">
                    <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => chat(m)}><MessageSquare /> Chat</Button>
                    <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setViewing(m)}><Eye /> Details</Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button size="sm" variant="ghost" className="h-7 px-2" aria-label={`More actions for ${m.name}`}><MoreHorizontal /></Button></DropdownMenuTrigger>
                      <DropdownMenuContent>
                        {m.kind !== "adapter" && <DropdownMenuItem onSelect={() => setNamer({ kind: "quantize", m })}><Shrink /> Shrink to int8…</DropdownMenuItem>}
                        {m.kind === "adapter" && <DropdownMenuItem onSelect={() => setNamer({ kind: "merge", m })}><Merge /> Merge into a base model…</DropdownMenuItem>}
                        {m.kind !== "run" && <DropdownMenuItem onSelect={() => publish(m)}><Share2 /> Share with peers</DropdownMenuItem>}
                        <DropdownMenuItem asChild><a href={`${getServerUrl()}/api/model/download?kind=${m.kind}&name=${encodeURIComponent(m.name)}`}><Download /> Export file</a></DropdownMenuItem>
                        <DropdownMenuItem className="text-destructive" onSelect={() => remove(m)}><Trash2 /> Delete</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div></TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
          )}
        </TabsContent>
        <TabsContent value="sharing"><Sharing /></TabsContent>
      </Tabs>
      <ImportBase open={dlg === "base"} onClose={() => setDlg(null)} />
      <ImportAdapter open={dlg === "adapter"} onClose={() => setDlg(null)} />
      <Namer target={namer} onClose={() => setNamer(null)} />
      <Details m={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}

/** A GPT-2 family folder (config.json + model.safetensors, plus vocab.json and merges.txt for its tokenizer). */
function ImportBase({ open, onClose }: { open: boolean; onClose: () => void }) {
  const f = useFields({ dir: "", name: "", ctx: "256", lic: false });
  const imp = useAct(Imported, "POST", "import", R), name = f.v.name.trim();
  const done = () => { imp.reset(); onClose(); };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && done()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader><DialogTitle>Import a base model</DialogTitle><DialogDescription>An open checkpoint in a folder on the model server's machine: config.json and model.safetensors, plus vocab.json and merges.txt if it brings its tokenizer.</DialogDescription></DialogHeader>
        <Field label="Folder path"><Input placeholder="C:/models/gpt2" {...f.bind("dir")} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name"><Input placeholder="gpt2-small" {...f.bind("name")} /></Field>
          <Field label="Max context to keep" hint="Longer contexts use more memory."><Input type="number" min={16} {...f.bind("ctx")} /></Field>
        </div>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-4 accent-primary" {...f.check("lic")} /> The licence of this model allows my use (commercial use, derivatives).</label>
        {imp.data && <p className="text-sm text-primary">Imported: {imp.data.arch}, {count(imp.data.params)} parameters, context {imp.data.cfg.ctx}, tokenizer {imp.data.tokenizer ?? "none (add one on the Tokenizers page)"}.</p>}
        <DialogFooter className="items-center"><Err m={imp} /><Button variant="ghost" onClick={done}>{imp.isSuccess ? "Close" : "Cancel"}</Button>
          <Button disabled={!f.v.dir.trim() || !/^[\w.-]+$/.test(name) || !f.v.lic || imp.isPending} onClick={() => imp.mutate({ dir: f.v.dir.trim(), name, maxCtx: f.num("ctx"), licenseOk: f.v.lic })}>{imp.isPending ? "Importing…" : "Import"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ImportAdapter({ open, onClose }: { open: boolean; onClose: () => void }) {
  const f = useFields({ path: "" }), imp = useAct(Any, "POST", "adapter/import", R);
  const done = () => { imp.reset(); f.set({ path: "" }); onClose(); };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && done()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Import an adapter</DialogTitle><DialogDescription>A LoRA adapter file (.adapter) on the model server's machine. It works on the base model it was trained on.</DialogDescription></DialogHeader>
        <Field label="File path"><Input placeholder="C:/adapters/my.adapter" {...f.bind("path")} /></Field>
        <DialogFooter className="items-center"><Err m={imp} /><Button variant="ghost" onClick={done}>Cancel</Button><Button disabled={!f.v.path.trim() || imp.isPending} onClick={() => imp.mutate({ path: f.v.path.trim() }, { onSuccess: done })}>Import</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Shrink a model to int8, or merge an adapter into a new base model: both write a new base. */
function Namer({ target, onClose }: { target: { kind: "quantize" | "merge"; m: M } | null; onClose: () => void }) {
  const f = useFields({ name: "" }), quant = useAct(Quant, "POST", "quantize", R), merge = useAct(Any, "POST", "adapter/merge", R);
  const [seen, setSeen] = useState<unknown>(null);
  if (target !== seen) { setSeen(target); f.set({ name: target ? `${target.m.name}${target.kind === "quantize" ? "-q8" : "-merged"}` : "" }); quant.reset(); merge.reset(); }
  const name = f.v.name.trim(), q = target?.kind === "quantize", m = q ? quant : merge;
  return (
    <Dialog open={target !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{q ? "Shrink to int8" : "Merge into a base model"}</DialogTitle><DialogDescription>{q ? `Stores ${target?.m.name} with 8-bit weights: about 4× smaller, with a little rounding error. It is saved as a new base model; the original stays.` : `Bakes ${target?.m.name} into its base model and saves the result as a new base model. The adapter stays. A configured safety gate may block this.`}</DialogDescription></DialogHeader>
        <Field label="Name of the new base model"><Input {...f.bind("name")} /></Field>
        {quant.data && q && <p className="text-sm text-primary">{mb(quant.data.from)} → {mb(quant.data.to)} ({(quant.data.from / quant.data.to).toFixed(1)}× smaller). It is now listed as a base model.</p>}
        {merge.isSuccess && !q && <p className="text-sm text-primary">Done. It is now listed as a base model.</p>}
        <DialogFooter className="items-center"><Err m={m} /><Button variant="ghost" onClick={onClose}>{m.isSuccess ? "Close" : "Cancel"}</Button>
          <Button disabled={!/^[\w.-]+$/.test(name) || m.isPending || m.isSuccess} onClick={() => (q ? quant.mutate({ model: `${target!.m.kind === "run" ? "run" : "base"}:${target!.m.name}`, name }) : merge.mutate({ adapter: target!.m.name, name }))}>{q ? "Shrink" : "Merge"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Details({ m, onClose }: { m: M | null; onClose: () => void }) {
  const rows: [string, ReactNode][] = m ? [
    ["Kind", KINDS[m.kind]], ["Size on disk", mb(m.bytes)], ["Created", new Date(m.at).toLocaleString()],
    ...(m.params != null ? [["Parameters", m.params.toLocaleString()] as [string, ReactNode]] : []),
    ...(m.cfg ? [["Shape", `${m.cfg.layers} layer${m.cfg.layers === 1 ? "" : "s"}, ${m.cfg.dim} wide, ${m.cfg.heads} heads`], ["Context", `${m.cfg.ctx} tokens`], ["Vocabulary", m.cfg.vocab.toLocaleString()]] as [string, ReactNode][] : []),
    ...(m.rank ? [["LoRA rank", String(m.rank)] as [string, ReactNode]] : []),
    ["Tokenizer", m.tokenizer ?? "none"], ["Training steps", String(m.step)],
    ...(m.quantized ? [["Precision", "int8 (shrunk)"] as [string, ReactNode]] : []),
    ...(m.base ? [["Base model", m.base.replace("base:", "")] as [string, ReactNode]] : []),
    ...(m.origin ? [["Origin", m.origin] as [string, ReactNode]] : []),
    ...(m.usedBy.length ? [["Adapters on it", m.usedBy.join(", ")] as [string, ReactNode]] : []),
  ] : [];
  return (
    <Dialog open={m !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{m?.name}</DialogTitle><DialogDescription>Read from the model file's header.</DialogDescription></DialogHeader>
        <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2 text-sm">{rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="break-all">{v}</dd></div>)}</dl>
      </DialogContent>
    </Dialog>
  );
}
