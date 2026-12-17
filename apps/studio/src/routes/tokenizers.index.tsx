import { useMutation, useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/page-header";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { BarChart3, Play, Plus, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { CopyButton } from "@/components/copy-button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { api } from "../lib/api";
import { stateQuery } from "../lib/db";
import { DataTable, Err, palette, useAct, useFields } from "../lib/ui";

export const Route = createFileRoute("/tokenizers/")({ component: Tokenizers });

const List = type({ id: "string", modality: "string", vocabSize: "number", custom: "boolean", usedBy: "string[]" }).array();
const Tokenized = type({ ids: "number[]", pieces: "string[]", count: "number" });
const Cmp = type({ id: "string", tokens: "number", tokensPerWord: "number", charsPerToken: "number" }).array();
const Trained = type({ id: "string", vocab: "number", chars: "number" });
const Eff = type({ id: "string", tokensPerChar: { "[string]": "number" } }).array();
const Ok = type({ ok: "boolean" });
type Tok = typeof List.infer[number];

const Field = ({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) => <div className={`grid gap-1.5 ${className ?? ""}`}><Label>{label}</Label>{children}{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>;

/** All tokenizers: try one, train a new one, compare efficiency, remove trained ones. */
function Tokenizers() {
  const list = useQuery({ queryKey: ["tokenizers"], queryFn: () => api(List, "GET", "tokenizers"), refetchOnMount: "always" });
  const [trying, setTrying] = useState<Tok | null>(null), [training, setTraining] = useState(false), [comparing, setComparing] = useState(false);
  const del = useAct(Ok, "DELETE", (b: { id: string }) => `tokenizer?id=${encodeURIComponent(b.id)}`, [["tokenizers"], ["state"]]);
  const textIds = list.data?.filter((t) => t.modality === "text").map((t) => t.id) ?? [];
  return (
    <div className="space-y-6">
      <PageHeader crumbs={[{ label: "Tokenizers" }]} title="Tokenizers" description={"How text, images, audio and video are cut into the pieces the model reads. Fewer tokens per word is cheaper to train on."}>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => setComparing(true)}><BarChart3 /> Compare efficiency</Button>
          <Button onClick={() => setTraining(true)}><Plus /> New tokenizer</Button>
        </div>
      </PageHeader>
      {list.error && <p className="text-sm text-destructive">{list.error.message}</p>}
      {!!list.data?.length && (
        <Table>
          <TableHeader><TableRow><TableHead>Tokenizer</TableHead><TableHead>Modality</TableHead><TableHead className="text-right">Vocab</TableHead><TableHead className="w-full">Origin</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>{list.data.map((t) => (
            <TableRow key={t.id}>
              <TableCell className="font-mono font-medium whitespace-nowrap">{t.id}</TableCell>
              <TableCell className="text-muted-foreground">{t.modality}</TableCell>
              <TableCell className="text-right tabular-nums">{t.vocabSize.toLocaleString()}</TableCell>
              <TableCell><div className="flex flex-wrap items-center gap-1"><Badge variant={t.custom ? "default" : "secondary"}>{t.custom ? "trained" : "built-in"}</Badge>{t.usedBy.map((m) => <Badge key={m} variant="outline">used by {m}</Badge>)}</div></TableCell>
              <TableCell className="w-px"><div className="flex items-center justify-end gap-1">
                {t.modality === "text" && <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setTrying(t)}><Play /> Try</Button>}
                {t.custom && <Button size="sm" variant="ghost" className="h-7 px-2 text-destructive hover:bg-destructive/15" disabled={del.isPending || t.usedBy.length > 0} title={t.usedBy.length ? "In use by a mixture" : undefined} onClick={() => confirm(`Remove ${t.id}? Its files stay on disk.`) && del.mutate({ id: t.id })}><Trash2 /> Delete</Button>}
              </div></TableCell>
            </TableRow>
          ))}</TableBody>
        </Table>
      )}
      <Err m={del} />
      <TryDialog tok={trying} ids={textIds} onClose={() => setTrying(null)} />
      <TrainDialog open={training} onClose={() => setTraining(false)} />
      <EfficiencyDialog open={comparing} ids={textIds} onClose={() => setComparing(false)} />
    </div>
  );
}

/** The text as the tokens that make it up: each chip shows the characters one token covers, its id underneath. */
function Pieces({ data }: { data: typeof Tokenized.infer }) {
  const chips: { text: string; ids: number[] }[] = [];
  let pending: number[] = [];
  data.ids.forEach((id, i) => { pending.push(id); const text = data.pieces[i]!; if (text !== "") { chips.push({ text, ids: pending }); pending = []; } });
  if (pending.length) chips.push({ text: "\uFFFD", ids: pending });
  const show = (t: string) => t.replace(/\n/g, "↵").replace(/\t/g, "⇥").replace(/^ +| +$/g, (m) => "·".repeat(m.length));
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm text-muted-foreground">{data.count} tokens{data.count > data.ids.length && ` (first ${data.ids.length} shown)`}. A dot is a space. Click a chip to copy its ids.</span><span className="flex"><CopyButton text={data.ids.join(" ")} label="Copy ids" /><CopyButton text={JSON.stringify(data.ids)} label="Copy as JSON" /></span></div>
      <div className="flex max-h-60 flex-wrap gap-1 overflow-auto rounded-md border bg-background/40 p-2">
        {chips.map((c, i) => (
          <button type="button" key={i} onClick={() => navigator.clipboard.writeText(c.ids.join(" "))} title={`token id${c.ids.length > 1 ? "s" : ""} ${c.ids.join(" ")} (click to copy)`} className="flex cursor-copy flex-col items-center rounded px-1.5 py-0.5 text-black" style={{ background: palette[i % 5] }}>
            <span className="font-mono text-sm leading-tight whitespace-pre">{show(c.text)}</span>
            <span className="text-[10px] leading-tight opacity-70">{c.ids.join("+")}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Tokenize a sample with one tokenizer; compare every text tokenizer on it. */
function TryDialog({ tok, ids, onClose }: { tok: Tok | null; ids: string[]; onClose: () => void }) {
  const [text, setText] = useState("olá, mundo!");
  const run = useMutation({ mutationFn: () => api(Tokenized, "POST", "tokenize", { tokenizer: tok!.id, text }) });
  const cmp = useAct(Cmp, "POST", "tokenizer/compare");
  const max = Math.max(1, ...(cmp.data?.map((y) => y.tokens) ?? []));
  return (
    <Dialog open={tok !== null} onOpenChange={(o) => { if (!o) { run.reset(); cmp.reset(); onClose(); } }}>
      <DialogContent>
        <DialogHeader><DialogTitle className="font-mono">{tok?.id}</DialogTitle><DialogDescription>See how this tokenizer cuts a piece of text.</DialogDescription></DialogHeader>
        <Field label="Text"><Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} /></Field>
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={run.isPending} onClick={() => run.mutate()}>Tokenize</Button>
          <Button variant="outline" onClick={() => cmp.mutate({ text, ids })}>Compare with all</Button>
          {run.error && <span className="text-sm text-destructive">{run.error.message}</span>}<Err m={cmp} />
        </div>
        {run.data && <Pieces data={run.data} />}
        {cmp.data?.map((x) => (
          <div className="flex items-center gap-2 text-sm" key={x.id}>
            <span className="w-36 shrink-0 truncate font-mono">{x.id}</span>
            <div className="h-3.5 rounded-sm" style={{ width: `${(x.tokens / max) * 50}%`, background: palette[0] }} />
            <span className="text-muted-foreground">{x.tokens} tokens · {x.tokensPerWord.toFixed(2)}/word</span>
          </div>
        ))}
      </DialogContent>
    </Dialog>
  );
}

/** Train a BPE tokenizer from a text source (optionally a weighted mix, optionally extending an existing one). */
function TrainDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data } = useQuery(stateQuery());
  const f = useFields({ src: "", name: "ptbr", vocab: "1000", mix: "", extend: "" });
  const src = f.v.src || data?.workspace.sources.find((s) => s.modality === "text")?.id || "";
  const train = useAct(Trained, "POST", "tokenizer/train", [["tokenizers"], ["state"], ["state", "sources"]]);
  const mix = () => f.v.mix.split(",").map((x) => x.trim()).filter(Boolean).map((x) => { const [source, w] = x.split(":"); return { source: source!.trim(), weight: +w! || 1 }; });
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { train.reset(); onClose(); } }}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader><DialogTitle>New tokenizer</DialogTitle><DialogDescription>Learns BPE merges from a text dataset (first 5M characters), so your language needs fewer tokens per word.</DialogDescription></DialogHeader>
        <form className="grid gap-4" onSubmit={(e) => e.preventDefault()}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name"><Input {...f.bind("name")} /></Field>
            <Field label="Vocabulary size"><Input type="number" min={300} {...f.bind("vocab")} /></Field>
          </div>
          <Field label="Dataset"><NativeSelect className="h-9" {...f.bind("src")} value={src}>{data?.workspace.sources.filter((s) => s.modality === "text").map((s) => <option key={s.id}>{s.id}</option>)}</NativeSelect></Field>
          <Field label="Weighted mix (optional)" hint="Overrides the dataset above. Format dataset:weight, comma separated."><Input placeholder="pt:3, en:1, code:1" {...f.bind("mix")} /></Field>
          <Field label="Extend an existing tokenizer (optional)" hint="Keeps its token ids and adds new merges."><NativeSelect className="h-9" {...f.bind("extend")}><option value="">No, train from scratch</option>{data?.tokenizers.filter((t) => t.id.startsWith("bpe/")).map((t) => <option key={t.id}>{t.id}</option>)}</NativeSelect></Field>
        </form>
        {train.data && <p className="text-sm text-primary">Trained <b>{train.data.id}</b>: vocab {train.data.vocab} from {train.data.chars.toLocaleString()} characters.</p>}
        <DialogFooter className="items-center"><Err m={train} /><Button variant="ghost" onClick={onClose}>Close</Button>
          <Button disabled={train.isPending || !f.v.name.trim() || (!src && !f.v.mix.trim())} onClick={() => train.mutate({ source: src, name: f.v.name.trim(), vocab: f.num("vocab"), extend: f.v.extend, sources: mix() })}>Train</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Tokens per character of every text tokenizer on a PT, an EN and a code snippet. */
function EfficiencyDialog({ open, ids, onClose }: { open: boolean; ids: string[]; onClose: () => void }) {
  const f = useFields({ pt: "A educação e a informação chegam à população.", en: "Education and information reach the people.", code: "const r = items.map((x) => add(x.a, x.b));" });
  const eff = useAct(Eff, "POST", "tokenizer/efficiency");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader><DialogTitle>Compare efficiency</DialogTitle><DialogDescription>Tokens per character of every text tokenizer on three snippets. Lower is better.</DialogDescription></DialogHeader>
        <Field label="Portuguese"><Input {...f.bind("pt")} /></Field><Field label="English"><Input {...f.bind("en")} /></Field><Field label="Code"><Input {...f.bind("code")} /></Field>
        <div className="flex items-center gap-3"><Button disabled={eff.isPending} onClick={() => eff.mutate({ ids, texts: { pt: f.v.pt, en: f.v.en, code: f.v.code } })}>Run</Button><Err m={eff} /></div>
        {eff.data && <DataTable rows={eff.data.map((x) => ({ id: x.id, pt: x.tokensPerChar.pt?.toFixed(3), en: x.tokensPerChar.en?.toFixed(3), code: x.tokensPerChar.code?.toFixed(3) }))} cols={[["id", "tokenizer"], ["pt", "PT"], ["en", "EN"], ["code", "code"]]} />}
      </DialogContent>
    </Dialog>
  );
}
