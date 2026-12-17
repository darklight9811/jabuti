import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/page-header";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { Check, Server, ShieldCheck, Sparkles, Trash2, UserRound } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { api } from "../lib/api";
import { queryClient } from "../lib/db";
import { openrouterQuery } from "../lib/openrouter";
import { Any } from "../lib/schemas";
import { getServerUrl, setServerUrl } from "../lib/server-url";
import { Err, useAct, useFields } from "../lib/ui";

export const Route = createFileRoute("/settings")({ component: Settings });

const Gov = type({ policy: { allowedLicenses: "string[]", allowedOrigins: "string[]", pii: "string" } });
const Health = type({ ok: "boolean", name: "string", url: "string" });
const Scan = type({ findings: type({ kind: "string", text: "string" }).array(), redacted: "string" });
const list = (v: string) => v.split(",").map((x) => x.trim()).filter(Boolean);

const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <div className="grid gap-1.5"><Label>{label}</Label>{children}{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>;
const Panel = ({ title, note, children }: { title: string; note: string; children: ReactNode }) => (
  <Card><CardHeader><CardTitle className="text-primary">{title}</CardTitle><CardDescription>{note}</CardDescription></CardHeader><CardContent className="grid gap-4">{children}</CardContent></Card>
);

/** Studio settings: the connection and this browser's data, and the data policy the model server enforces. */
function Settings() {
  return (
    <div className="space-y-6">
      <PageHeader crumbs={[{ label: "Settings" }]} title="Settings" description={"Connection, data policy and who you annotate as."} />
      <Tabs defaultValue="general">
        <TabsList>
          <TabsTrigger value="general"><Server />General</TabsTrigger>
          <TabsTrigger value="policy"><ShieldCheck />Data policy</TabsTrigger>
          <TabsTrigger value="annotator"><UserRound />Annotator</TabsTrigger>
          <TabsTrigger value="openrouter"><Sparkles />OpenRouter</TabsTrigger>
        </TabsList>
        <TabsContent value="general" className="grid gap-5"><Connection /></TabsContent>
        <TabsContent value="policy" className="grid gap-5"><Policy /><PiiTest /></TabsContent>
        <TabsContent value="annotator"><Annotator /></TabsContent>
        <TabsContent value="openrouter"><OpenRouter /></TabsContent>
      </Tabs>
    </div>
  );
}

function Connection() {
  const [url, setUrl] = useState(getServerUrl), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null), [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const clean = url.trim().replace(/\/+$/, ""), out = Health(await (await fetch(`${clean}/health`)).json());
      if (out instanceof type.errors) throw new Error("that is not a jabuti model server");
      setServerUrl(clean); queryClient.clear(); setMsg({ ok: true, text: `Connected to ${out.name}.` });
    } catch (e) { setMsg({ ok: false, text: (e as Error).message || "could not reach the server" }); }
    setBusy(false);
  };
  const empty = () => {
    if (!confirm("Empty local data? This forgets the server URL and your saved name, and returns to setup. Nothing on the server is deleted.")) return;
    Object.keys(localStorage).filter((k) => k.startsWith("jabuti")).forEach((k) => localStorage.removeItem(k));
    queryClient.clear(); location.assign("/");
  };
  return (
    <>
      <Panel title="Model server" note="The server this studio talks to. It is checked before it is saved.">
        <Field label="Server URL"><Input value={url} placeholder="http://localhost:3000" onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} /></Field>
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={busy || !url.trim() || url.trim().replace(/\/+$/, "") === getServerUrl()} onClick={save}>Save</Button>
          {msg && <span className={`flex items-center gap-1.5 text-sm ${msg.ok ? "text-primary" : "text-destructive"}`}>{msg.ok && <Check className="size-4" />}{msg.text}</span>}
        </div>
      </Panel>
      <Panel title="Local data" note="What this studio keeps in your browser: the server URL and your annotator name. Datasets, mixtures and models live on the server and are not touched.">
        <div><Button variant="destructive" onClick={empty}><Trash2 /> Empty local data</Button></div>
      </Panel>
    </>
  );
}

/** Allow-lists for licences and origins, and what to do with personal data. Enforced by the server when a job starts. */
function Policy() {
  const gov = useQuery({ queryKey: ["gov"], queryFn: () => api(Gov, "GET", "gov") });
  const f = useFields({ lic: "", org: "", pii: "redact" });
  const p = gov.data?.policy;
  useEffect(() => { if (p) f.set({ lic: p.allowedLicenses.join(", "), org: p.allowedOrigins.join(", "), pii: p.pii }); }, [p]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useAct(Any, "PUT", "gov/policy", [["gov"]]);
  return (
    <Panel title="Data policy" note="Jobs refuse datasets outside these allow-lists (empty means not configured). Personal data is handled when samples are read, on workers too.">
      <Field label="Allowed licences" hint="Comma separated."><Input placeholder="CC0, CC-BY-4.0" {...f.bind("lic")} /></Field>
      <Field label="Allowed origins" hint="Comma separated."><Input placeholder="gov.br, wikipedia.org" {...f.bind("org")} /></Field>
      <Field label="Personal data (PII)" hint="Redact masks e-mails, phone numbers and CPF; drop removes the whole sample."><NativeSelect className="h-9" {...f.bind("pii")}><option>redact</option><option>drop</option><option>off</option></NativeSelect></Field>
      <div className="flex items-center gap-3"><Button disabled={save.isPending} onClick={() => save.mutate({ allowedLicenses: list(f.v.lic), allowedOrigins: list(f.v.org), pii: f.v.pii })}>Save policy</Button>{save.isSuccess && <span className="flex items-center gap-1.5 text-sm text-primary"><Check className="size-4" />Saved</span>}<Err m={save} /></div>
    </Panel>
  );
}

function PiiTest() {
  const f = useFields({ text: "Ligue para (11) 91234-5678 ou escreva a maria@exemplo.com.br, CPF 529.982.247-25" });
  const scan = useAct(Scan, "POST", "gov/scan");
  return (
    <Panel title="Try the PII filter" note="See what would be found and masked in a piece of text.">
      <Textarea rows={3} {...f.bind("text")} />
      <div className="flex items-center gap-3"><Button variant="outline" disabled={scan.isPending} onClick={() => scan.mutate({ text: f.v.text })}>Test filter</Button><Err m={scan} /></div>
      {scan.data && <pre>{scan.data.findings.map((x) => `${x.kind}: ${x.text}`).join("\n") || "nothing found"}{"\n→ "}{scan.data.redacted}</pre>}
    </Panel>
  );
}

const WHO = "jabuti-who"; // same key the annotation page reads

/** Who your annotation work is attributed to. Self-declared: it is stored in this browser only. */
function Annotator() {
  const [saved, setSaved] = useState(() => localStorage.getItem(WHO) ?? ""), [name, setName] = useState(saved), [ok, setOk] = useState(false);
  const clean = name.trim();
  return (
    <Panel title="Annotator" note="Your name goes on the instructions, reviews and preferences you add. Names are self-declared, and authors cannot review their own items.">
      <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (!clean) return; localStorage.setItem(WHO, clean); setSaved(clean); setOk(true); setTimeout(() => setOk(false), 1500); }}>
        <Field label="Display name" hint="Kept in this browser only. Clearing local data removes it."><Input autoComplete="off" placeholder="your name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!clean || clean === saved}>Save</Button>
          {saved && <Button type="button" variant="ghost" onClick={() => { localStorage.removeItem(WHO); setSaved(""); setName(""); }}>Remove name</Button>}
          {ok && <span className="flex items-center gap-1.5 text-sm text-primary"><Check className="size-4" />Saved</span>}
          {!saved && !ok && <span className="text-sm text-muted-foreground">No name set yet. The annotation page will ask for one.</span>}
        </div>
      </form>
    </Panel>
  );
}

/** The OpenRouter key and default model, stored in the model server's database (the key is never sent back to the browser). */
function OpenRouter() {
  const cfg = useQuery(openrouterQuery());
  const [key, setKey] = useState(""), [model, setModel] = useState<string | null>(null);
  const save = useAct(Any, "PUT", "settings/openrouter", [["openrouter"]]);
  const shown = model ?? cfg.data?.model ?? "";
  return (
    <Panel title="OpenRouter" note="Lets the Import page have a model write training data. The key is saved on the model server, in its database, and is not shown again.">
      <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate({ ...(key ? { apiKey: key } : {}), model: shown }, { onSuccess: () => setKey("") }); }}>
        <Field label="API key" hint={cfg.data?.keySet ? `A key ending in ${cfg.data.keyHint} is saved. Type a new one to replace it.` : "Create one at openrouter.ai/keys."}><Input type="password" autoComplete="off" placeholder={cfg.data?.keySet ? "••••••••••••" : "sk-or-…"} value={key} onChange={(e) => setKey(e.target.value)} /></Field>
        <Field label="Default model" hint="Any model id from openrouter.ai/models. You can pick another one per import."><Input placeholder="e.g. anthropic/claude-sonnet-4.5" value={shown} onChange={(e) => setModel(e.target.value)} /></Field>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={save.isPending || (!key && shown === (cfg.data?.model ?? ""))}>Save</Button>
          {cfg.data?.keySet && <Button type="button" variant="ghost" className="text-destructive hover:bg-destructive/15" onClick={() => confirm("Remove the saved API key?") && save.mutate({ apiKey: "" })}><Trash2 />Remove key</Button>}
          {save.isSuccess && <span className="flex items-center gap-1.5 text-sm text-primary"><Check className="size-4" />Saved</span>}
          <Err m={save} />{cfg.error && <span className="text-sm text-destructive">{cfg.error.message}</span>}
        </div>
      </form>
    </Panel>
  );
}
