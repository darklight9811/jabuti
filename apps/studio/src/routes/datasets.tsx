import { createFileRoute, Link } from "@tanstack/react-router";
import { PageHeader } from "@/components/page-header";
import { type } from "arktype";
import { Check, ExternalLink, FolderOpen, GitBranch, Globe, Loader2, Search, Sparkles, Type } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { sources } from "../lib/db";
import { openrouterQuery } from "../lib/openrouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "../lib/api";
import { useAct, useFields } from "../lib/ui";

export const Route = createFileRoute("/datasets")({ component: Datasets });

const Made = type({ id: "string", files: "number", chars: "number", failed: type({ url: "string", why: "string" }).array() });
type M = ReturnType<typeof useAct<typeof Made>>;
const refresh = [["state"], ["state", "sources"]];

const Field = ({ label, children, className }: { label: string; children: ReactNode; className?: string }) => <div className={`grid gap-1.5 ${className ?? ""}`}><Label>{label}</Label>{children}</div>;

/** Hoisted: defining it inside Datasets would remount the inputs (and drop focus) on every keystroke. */
const Panel = ({ icon, title, note, m, go, label, ready, children }: { icon: ReactNode; title: string; note: string; m: M; go: () => void; label: string; ready: boolean; children: ReactNode }) => (
  <Card>
    <CardHeader><CardTitle className="flex items-center gap-2 text-primary [&_svg]:size-4">{icon}{title}</CardTitle><CardDescription>{note}</CardDescription></CardHeader>
    <CardContent className="grid gap-4">
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={!ready || m.isPending} onClick={go}>{m.isPending && <Loader2 className="animate-spin" />}{label}</Button>
        {m.error && <span className="text-sm text-destructive">{m.error.message}</span>}
      </div>
      {m.data && (
        <div className="rounded-md border border-primary/30 bg-primary/5 p-3 text-sm">
          <div className="flex items-center gap-2 text-primary"><Check className="size-4" />Saved <b>{m.data.id}</b>: {m.data.files} file(s), {m.data.chars.toLocaleString()} characters, added to Data sources.</div>
          <Link to="/entries/$id" params={{ id: m.data.id }} className="mt-1 inline-block underline">View entries</Link>
          {m.data.failed.map((x) => <div key={x.url} className="text-destructive">{x.url}: {x.why}</div>)}
        </div>
      )}
    </CardContent>
  </Card>
);

/** Point at a folder that already holds text files: no copying, it becomes a folder source as is. */
function Register() {
  const f = useFields({ name: "", path: "", lic: "", mod: "text" }), [done, setDone] = useState("");
  const ok = !!f.v.name.trim() && !!f.v.path.trim();
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2 text-primary [&_svg]:size-4"><FolderOpen />Existing folder</CardTitle><CardDescription>Register a folder on the model server's machine. Every file inside becomes one entry; nothing is copied. Images, audio and video are tokenized by the built-in image/patch, audio/mulaw and video/frames tokenizers (JPEG, MP3 and video need ffmpeg installed).</CardDescription></CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name"><Input placeholder="my-folder" {...f.bind("name")} /></Field>
          <Field label="Licence"><Input placeholder="e.g. CC-BY-4.0" {...f.bind("lic")} /></Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
          <Field label="Folder path"><Input placeholder="C:/data/corpus or /srv/corpus" {...f.bind("path")} /></Field>
          <Field label="Contains"><NativeSelect className="h-9" {...f.bind("mod")}><option value="text">text</option><option value="image">images</option><option value="audio">audio</option><option value="video">video</option></NativeSelect></Field>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={!ok} onClick={() => { const id = f.v.name.trim(); sources.insert({ id, kind: "folder", modality: f.v.mod, path: f.v.path.trim(), license: f.v.lic.trim() || undefined } as never); f.set({ name: "", path: "", lic: "", mod: "text" }); setDone(id); }}>Register</Button>
          {done && <span className="flex items-center gap-2 text-sm text-primary"><Check className="size-4" />Added <b>{done}</b>. <Link to="/entries/$id" params={{ id: done }} className="underline">View entries</Link></span>}
        </div>
      </CardContent>
    </Card>
  );
}

const HfList = type({ id: "string", license: "string", downloads: "number", likes: "number", gated: "boolean", languages: "string[]", url: "string" }).array();

const HfInfo = type({ partial: "boolean", splits: type({ config: "string", split: "string", bytes: "number", files: "unknown[]" }).array() });
const Started = type({ id: "string", bytes: "number", files: "number" });
const Job = type({ id: "string", name: "string", dataset: "string", state: "'running' | 'done' | 'failed' | 'cancelled'", rows: "number", shards: "number", bytes: "number", filesDone: "number", filesTotal: "number", column: "string", "error?": "string" }).array();
const gb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} MB`);

/** Pick a split, a row limit and a name, then start the background copy. Big splits ask for confirmation first. */
function HfImport({ pick }: { pick: { id: string; license: string } }) {
  const info = useQuery({ queryKey: ["hf-info", pick.id], queryFn: () => api(HfInfo, "GET", `huggingface/info?dataset=${encodeURIComponent(pick.id)}`), retry: false });
  const f = useFields({ name: pick.id.split("/").pop()!.toLowerCase().replace(/[^a-z0-9_-]/g, "-").slice(0, 60), split: "", rows: "", column: "" });
  const start = useAct(Started, "POST", "datasets/huggingface", [["hf-jobs"]]);
  const sp = info.data?.splits.find((x) => `${x.config}/${x.split}` === f.v.split) ?? info.data?.splits.find((x) => x.split === "train") ?? info.data?.splits[0];
  const rows = f.num("rows") > 0 ? Math.floor(f.num("rows")) : 0;
  const go = () => {
    if (!sp) return;
    if (!rows && sp.bytes > 5e8 && !confirm(`Copy ALL of ${pick.id} (${sp.config}/${sp.split})? Its files total ${gb(sp.bytes)}, and the text is stored on the model server's disk. You can cancel while it runs.`)) return;
    start.mutate({ name: f.v.name.trim(), dataset: pick.id, config: sp.config, split: sp.split, column: f.v.column.trim(), maxRows: rows || undefined, license: pick.license });
  };
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2 text-primary [&_svg]:size-4"><Search />Import {pick.id}</CardTitle>
        <CardDescription>{pick.license ? `Licence: ${pick.license}. It is saved with the dataset.` : "This dataset declares no licence. Treat it as not cleared for training until you have checked."}</CardDescription></CardHeader>
      <CardContent className="grid gap-4">
        {info.isPending && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Reading the file list…</p>}
        {info.error && <p className="text-sm text-destructive">{info.error.message}</p>}
        {info.data?.partial && <p className="rounded-md border border-primary/30 bg-primary/5 p-3 text-sm">This dataset is very large: Hugging Face converted only its first part to the format used here, so only that part can be imported.</p>}
        {sp && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name"><Input {...f.bind("name")} /></Field>
              <Field label="Split"><NativeSelect className="h-9" value={`${sp.config}/${sp.split}`} onChange={(e) => f.set((p) => ({ ...p, split: e.target.value }))}>{info.data!.splits.map((x) => <option key={`${x.config}/${x.split}`} value={`${x.config}/${x.split}`}>{x.config}/{x.split} ({x.files.length} files, {gb(x.bytes)})</option>)}</NativeSelect></Field>
              <Field label="Rows (empty copies all)"><Input type="number" min={1} placeholder="all rows" {...f.bind("rows")} /></Field>
              <Field label="Text column (optional)"><Input placeholder="auto: text, else the first text column" {...f.bind("column")} /></Field>
            </div>
            <p className="text-xs text-muted-foreground">Rows are packed into files of about 4 MB (shards), one document per paragraph block, so very large datasets stay fast to list and train on.{!rows && ` Copying everything downloads up to ${gb(sp.bytes)}.`}</p>
            <div className="flex flex-wrap items-center gap-3">
              <Button disabled={!f.v.name.trim() || start.isPending} onClick={go}>{start.isPending && <Loader2 className="animate-spin" />}Start import</Button>
              {start.error && <span className="text-sm text-destructive">{start.error.message}</span>}
              {start.data && <span className="flex items-center gap-1.5 text-sm text-primary"><Check className="size-4" />Started. Progress is below.</span>}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** Imports running or finished since the server started; the page polls while any is running. */
function HfJobs() {
  const qc = useQueryClient();
  const jobs = useQuery({ queryKey: ["hf-jobs"], queryFn: () => api(Job, "GET", "jobs"), refetchInterval: (q) => (q.state.data?.some((j) => j.state === "running") ? 1500 : false) });
  const del = useAct(type({ ok: "boolean" }), "DELETE", (b: { id: string }) => `jobs?id=${b.id}`, [["hf-jobs"], ["datasets"], ["state"]]);
  const was = useRef(0), running = jobs.data?.filter((j) => j.state === "running").length ?? 0;
  useEffect(() => { if (was.current > running) refresh.concat([["datasets"]]).forEach((k) => qc.invalidateQueries({ queryKey: k })); was.current = running; }, [running, qc]);
  if (!jobs.data?.length) return null;
  return (
    <Card>
      <CardHeader><CardTitle className="text-primary">Imports</CardTitle><CardDescription>Copying keeps going in the background; you can leave this page. A cancelled import keeps what was already copied.</CardDescription></CardHeader>
      <CardContent className="grid gap-3">
        {jobs.data.map((j) => (
          <div key={j.id} className="grid gap-1.5 rounded-md border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm"><b>{j.name}</b> <span className="text-muted-foreground">from {j.dataset}</span></span>
              <span className="flex items-center gap-2">
                <Badge variant={j.state === "failed" ? "destructive" : "secondary"}>{j.state}</Badge>
                {j.state === "running" ? <Button size="sm" variant="outline" className="h-7" disabled={del.isPending} onClick={() => del.mutate({ id: j.id })}>Cancel</Button> : <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => del.mutate({ id: j.id })}>Dismiss</Button>}
              </span>
            </div>
            {j.state === "running" && <div className="h-1.5 overflow-hidden rounded bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${Math.max(3, (j.filesDone / Math.max(1, j.filesTotal)) * 100)}%` }} /></div>}
            <p className="text-xs text-muted-foreground">{j.rows.toLocaleString()} rows · {j.shards} file(s) · {gb(j.bytes)} written · source file {Math.min(j.filesTotal, j.filesDone + (j.state === "running" ? 1 : 0))} of {j.filesTotal}{j.column && ` · column ${j.column}`}</p>
            {j.error && <p className="text-sm text-destructive">{j.error}</p>}
            {j.shards > 0 && j.state !== "running" && <Link to="/entries/$id" params={{ id: j.name }} className="text-sm underline">View entries</Link>}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

/** Search public Hugging Face datasets and copy one into a dataset here. Listing is metadata only; the licence of each dataset decides what you may do with its text. */
function HuggingFace() {
  const [q, setQ] = useState(""), [pick, setPick] = useState<(typeof HfList.infer)[number] | null>(null);
  const search = useMutation({ mutationFn: (term: string) => api(HfList, "GET", `huggingface/search?q=${encodeURIComponent(term)}`) });
  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2 text-primary [&_svg]:size-4"><Search />Hugging Face datasets</CardTitle>
          <CardDescription>Search the public catalogue, most downloaded first. The text is copied in the background, all of it or the first rows you choose, and only from open datasets: gated and private ones need an account and are not supported. Each dataset has its own licence, so check it before training; the licence tag is saved with the dataset.</CardDescription></CardHeader>
        <CardContent className="grid gap-4">
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); search.mutate(q); }}><Input placeholder="e.g. portuguese, wikipedia, instructions (empty lists the most popular)" value={q} onChange={(e) => setQ(e.target.value)} /><Button type="submit" disabled={search.isPending}>{search.isPending ? <Loader2 className="animate-spin" /> : <Search />}Search</Button></form>
          {search.error && <p className="text-sm text-destructive">{search.error.message}</p>}
          {search.data && search.data.length === 0 && <p className="text-sm text-muted-foreground">Nothing found.</p>}
          {!!search.data?.length && (
            <Table>
              <TableHeader><TableRow><TableHead className="w-full">Dataset</TableHead><TableHead>Licence</TableHead><TableHead>Language</TableHead><TableHead className="text-right">Downloads</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>{search.data.map((x) => (
                <TableRow key={x.id}>
                  <TableCell className="font-mono"><a href={x.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">{x.id}<ExternalLink className="size-3" /></a></TableCell>
                  <TableCell>{x.license ? <Badge variant="outline">{x.license}</Badge> : <Badge variant="outline" className="text-destructive">unknown</Badge>}</TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{x.languages.slice(0, 3).join(", ")}{x.languages.length > 3 ? "…" : ""}</TableCell>
                  <TableCell className="text-right tabular-nums">{x.downloads.toLocaleString()}</TableCell>
                  <TableCell className="w-px"><Button size="sm" variant="ghost" className="h-7 px-2" disabled={x.gated} title={x.gated ? "Gated: needs an account" : undefined} onClick={() => setPick(x)}>{x.gated ? "Gated" : "Use"}</Button></TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      {pick && <HfImport key={pick.id} pick={pick} />}
      <HfJobs />
    </div>
  );
}

/** Three ways to build a dataset; each writes text files under storage/datasets/<name> and adds a folder source (see Data). */
function Datasets() {
  const f = useFields({ sName: "", urls: "", sLic: "", limit: "10", tName: "", text: "", tLic: "", gName: "", repo: "", gLic: "", aName: "", ask: "", count: "10", aModel: "", aTemp: "1", aLic: "synthetic" });
  const cfg = useQuery(openrouterQuery()), ai = useAct(Made, "POST", "datasets/openrouter", refresh);
  const scrape = useAct(Made, "POST", "datasets/scrape", refresh), text = useAct(Made, "POST", "datasets/text", refresh), git = useAct(Made, "POST", "datasets/git", refresh);
  return (
    <div className="space-y-6">
      <PageHeader crumbs={[{ label: "Entries", to: "/entries" }, { label: "Import" }]} title="Import" description={"Import a new dataset from web pages, pasted text, a git repository, Hugging Face, an AI model or an existing folder."} />
      <Tabs defaultValue="scrape">
        <TabsList><TabsTrigger value="scrape"><Globe />Web pages</TabsTrigger><TabsTrigger value="text"><Type />Raw text</TabsTrigger><TabsTrigger value="git"><GitBranch />Git repository</TabsTrigger><TabsTrigger value="hf"><Search />Hugging Face</TabsTrigger><TabsTrigger value="ai"><Sparkles />AI generated</TabsTrigger><TabsTrigger value="folder"><FolderOpen />Existing folder</TabsTrigger></TabsList>
<TabsContent value="scrape"><Panel icon={<Globe />} title="Scrape web pages" m={scrape} label="Scrape" ready={!!f.v.sName && !!f.v.urls.trim()}
        note="One start URL per line. It follows links on the same site up to the page limit (default 10, at most 500). Check each site's terms and licence before training on it."
        go={() => scrape.mutate({ name: f.v.sName, urls: f.v.urls, license: f.v.sLic, limit: Math.min(500, Math.max(1, f.num("limit") || 10)) })}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Name"><Input placeholder="my-pages" {...f.bind("sName")} /></Field>
          <Field label="Licence"><Input placeholder="e.g. CC-BY-4.0" {...f.bind("sLic")} /></Field>
          <Field label="Max pages"><Input type="number" min={1} max={500} {...f.bind("limit")} /></Field>
        </div>
        <Textarea rows={4} placeholder="https://pt.wikipedia.org/wiki/Jabuti" {...f.bind("urls")} />
      </Panel></TabsContent>
      <TabsContent value="text"><Panel icon={<Type />} title="Raw text" m={text} label="Create" ready={!!f.v.tName && !!f.v.text.trim()}
        note="Paste text. Separate documents with a line containing only ---."
        go={() => text.mutate({ name: f.v.tName, text: f.v.text, license: f.v.tLic })}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name"><Input placeholder="my-text" {...f.bind("tName")} /></Field>
          <Field label="Licence"><Input placeholder="e.g. CC0-1.0" {...f.bind("tLic")} /></Field>
        </div>
        <Textarea rows={8} {...f.bind("text")} />
      </Panel></TabsContent>
      <TabsContent value="git"><Panel icon={<GitBranch />} title="Git repository" m={git} label="Clone" ready={!!f.v.gName && !!f.v.repo.trim()}
        note="Public http(s) repository, shallow clone. Keeps source, docs and config files (up to 2000 files of 200 KB), each starting with its path; skips lockfiles, node_modules and binaries. Respect the repository's licence."
        go={() => git.mutate({ name: f.v.gName, url: f.v.repo, license: f.v.gLic })}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name"><Input placeholder="my-repo" {...f.bind("gName")} /></Field>
          <Field label="Licence"><Input placeholder="e.g. MIT" {...f.bind("gLic")} /></Field>
        </div>
        <Field label="Repository URL"><Input placeholder="https://github.com/owner/repo" {...f.bind("repo")} /></Field>
      </Panel></TabsContent>
      <TabsContent value="hf"><HuggingFace /></TabsContent>
      <TabsContent value="ai"><Panel icon={<Sparkles />} title="AI generated (OpenRouter)" m={ai} label="Generate" ready={!!f.v.aName && !!f.v.ask.trim() && !!cfg.data?.keySet && !!(f.v.aModel.trim() || cfg.data.model)}
        note="A model writes one document per request from your instruction, each one different from the others. This uses your OpenRouter credit. Check the model's terms before training on its output."
        go={() => ai.mutate({ name: f.v.aName, instruction: f.v.ask, count: Math.min(200, Math.max(1, f.num("count") || 10)), model: f.v.aModel, temperature: f.num("aTemp"), license: f.v.aLic })}>
        {cfg.data && !cfg.data.keySet && <p className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">No OpenRouter key yet. Add one in <Link to="/settings" className="underline">Settings</Link> (OpenRouter tab).</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name"><Input placeholder="my-synthetic" {...f.bind("aName")} /></Field>
          <Field label="Licence"><Input placeholder="synthetic" {...f.bind("aLic")} /></Field>
        </div>
        <Field label="What should the documents be?"><Textarea rows={4} placeholder="e.g. Short Brazilian Portuguese dialogues between a customer and a bank clerk, about 150 words each." {...f.bind("ask")} /></Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Documents (1 to 200)"><Input type="number" min={1} max={200} {...f.bind("count")} /></Field>
          <Field label={`Model${cfg.data?.model ? ` (default ${cfg.data.model})` : ""}`}><Input placeholder={cfg.data?.model || "provider/model"} {...f.bind("aModel")} /></Field>
          <Field label="Temperature"><Input type="number" min={0} max={2} step={0.1} {...f.bind("aTemp")} /></Field>
        </div>
      </Panel></TabsContent>
      <TabsContent value="folder"><Register /></TabsContent>
      </Tabs>
    </div>
  );
}
